// Best Food Finder
// Data sources (all free, no API key):
//   - Photon (Komoot) for geocoding any place worldwide
//   - Overpass API for OpenStreetMap restaurant data
// Menus / pricing aren't on any free global API — we link to the restaurant
// site and a Google search for the menu.

const PHOTON = 'https://photon.komoot.io/api/';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter'
];

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const resultsEl = $('results');
const inputEl = $('location-input');

let lastSearch = null; // { lat, lon, label }
let map = null;
let markersLayer = null;
let centerMarker = null;

function ensureMap() {
  if (map || typeof L === 'undefined') return map;
  map = L.map('map', { zoomControl: true }).setView([20, 0], 2);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
    maxZoom: 19
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  return map;
}

function showMap() {
  document.getElementById('map').classList.add('visible');
  document.getElementById('view-toolbar').hidden = false;
  if (map) setTimeout(() => map.invalidateSize(), 50);
}
function hideMap() {
  document.getElementById('map').classList.remove('visible');
}
function isMapVisible() {
  return document.getElementById('map').classList.contains('visible');
}

inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') doSearchFromText();
});
$('search-btn').addEventListener('click', doSearchFromText);
$('geo-btn').addEventListener('click', doSearchFromGeolocation);
$('cuisine-filter').addEventListener('change', rerunIfPossible);
$('radius').addEventListener('change', rerunIfPossible);
$('sort').addEventListener('change', () => {
  if (lastSearch && lastSearch.elements) {
    renderResults(lastSearch.elements, lastSearch.lat, lastSearch.lon, lastSearch.label);
  }
});

$('toggle-map').addEventListener('click', () => {
  const btn = $('toggle-map');
  if (isMapVisible()) { hideMap(); btn.textContent = 'Show map'; }
  else { showMap(); btn.textContent = 'Hide map'; }
});

function rerunIfPossible() {
  if (lastSearch) searchByCoords(lastSearch.lat, lastSearch.lon, lastSearch.label);
}

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('error', !!isError);
}

async function doSearchFromText() {
  const q = inputEl.value.trim();
  if (!q) {
    setStatus('Type a city, neighborhood, or address (e.g. "Lisbon Alfama" or "Brooklyn Williamsburg").', true);
    return;
  }
  setStatus(`Looking up "${q}"...`);
  resultsEl.innerHTML = '';
  try {
    const place = await geocode(q);
    if (!place) {
      setStatus(`Could not find a place matching "${q}". Try a more specific name.`, true);
      return;
    }
    await searchByCoords(place.lat, place.lon, place.label);
  } catch (err) {
    setStatus(`Geocoding failed: ${err.message}`, true);
  }
}

function doSearchFromGeolocation() {
  if (!navigator.geolocation) {
    setStatus('Your browser does not support geolocation. Type a location instead.', true);
    return;
  }
  setStatus('Locating you...');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude } = pos.coords;
      await searchByCoords(latitude, longitude, 'your location');
    },
    (err) => setStatus(`Location error: ${err.message}`, true),
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
  );
}

async function geocode(query) {
  const url = `${PHOTON}?q=${encodeURIComponent(query)}&limit=1`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const f = data.features && data.features[0];
  if (!f) return null;
  const [lon, lat] = f.geometry.coordinates;
  const p = f.properties || {};
  const labelParts = [p.name, p.city, p.state, p.country].filter(Boolean);
  return { lat, lon, label: labelParts.join(', ') || query };
}

async function searchByCoords(lat, lon, label) {
  const radius = parseInt($('radius').value, 10);
  const cuisine = $('cuisine-filter').value;

  const radiusKm = radius / 1000;
  const radiusLabel = radiusKm >= 1 ? `${radiusKm} km` : `${radius} m`;
  setStatus(`Searching restaurants near ${label} (within ${radiusLabel})...${radius >= 50000 ? ' Large radius — this may take a few seconds.' : ''}`);

  // Scale timeout and result cap to the radius so big queries don't get truncated/time out.
  const timeout = radius >= 100000 ? 90 : radius >= 20000 ? 60 : 30;
  const cap = radius >= 100000 ? 1000 : radius >= 20000 ? 500 : 300;
  const cuisineFilter = cuisine ? `["cuisine"~"${cuisine}",i]` : '';
  const query = `
    [out:json][timeout:${timeout}];
    (
      node["amenity"="restaurant"]${cuisineFilter}(around:${radius},${lat},${lon});
      way["amenity"="restaurant"]${cuisineFilter}(around:${radius},${lat},${lon});
      relation["amenity"="restaurant"]${cuisineFilter}(around:${radius},${lat},${lon});
      node["amenity"="cafe"]${cuisineFilter}(around:${radius},${lat},${lon});
      node["amenity"="fast_food"]${cuisineFilter}(around:${radius},${lat},${lon});
    );
    out center tags ${cap};
  `;

  let elements = null;
  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      elements = data.elements || [];
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (elements === null) {
    setStatus(`Search failed: ${lastErr ? lastErr.message : 'all Overpass endpoints unreachable'}.`, true);
    return;
  }

  lastSearch = { lat, lon, label, elements };
  renderResults(elements, lat, lon, label);
}

function renderResults(elements, lat, lon, label) {
  const enriched = dedupeAndEnrich(elements, lat, lon);
  if (!enriched.length) {
    setStatus(`No restaurants found near ${label}. Try widening the radius or removing the cuisine filter.`);
    resultsEl.innerHTML = '';
    return;
  }
  const sortMode = $('sort').value;
  enriched.sort(sorters[sortMode]);

  setStatus(`Found ${enriched.length} place${enriched.length === 1 ? '' : 's'} near ${label}.`);
  resultsEl.innerHTML = enriched.map(card).join('');

  updateMap(enriched, lat, lon, label);
}

function updateMap(items, centerLat, centerLon, label) {
  if (typeof L === 'undefined') return; // Leaflet not loaded
  ensureMap();
  showMap();
  $('toggle-map').textContent = 'Hide map';

  // Update "Open area in Google Maps" link
  const gmapsAreaLink = `https://www.google.com/maps/search/restaurants/@${centerLat},${centerLon},15z`;
  $('open-in-gmaps').href = gmapsAreaLink;

  markersLayer.clearLayers();
  if (centerMarker) { map.removeLayer(centerMarker); centerMarker = null; }

  centerMarker = L.circleMarker([centerLat, centerLon], {
    radius: 9,
    color: '#a3e635',
    fillColor: '#22c55e',
    fillOpacity: 0.55,
    weight: 2
  }).bindPopup(`<strong>${escapeHtml(label)}</strong><br><small>Search center</small>`).addTo(map);

  const points = [[centerLat, centerLon]];

  items.forEach((item) => {
    if (!item.coords) return;
    const t = item.tags;
    const website = t.website || t['contact:website'];
    const city = t['addr:city'] || '';
    const cuisine = t.cuisine ? t.cuisine.replace(/_/g, ' ').replace(/;/g, ', ') : '';
    const distLine = isFinite(item.distance)
      ? (item.distance < 1 ? Math.round(item.distance * 1000) + ' m' : item.distance.toFixed(1) + ' km')
      : '';

    const popupHtml = `
      <strong>${escapeHtml(item.name)}</strong><br>
      ${cuisine ? `<span style="color:#a3e635">${escapeHtml(cuisine)}</span><br>` : ''}
      ${distLine ? `<small style="color:#9aa1b1">${distLine} from center</small><br>` : ''}
      <div style="margin-top:8px; display:flex; gap:8px; flex-wrap:wrap">
        ${website ? `<a href="${escapeAttr(normalizeUrl(website))}" target="_blank" rel="noopener">Website</a>` : ''}
        <a href="https://www.google.com/search?q=${encodeURIComponent(item.name + ' ' + city + ' menu')}" target="_blank" rel="noopener">Menu</a>
        <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.name + ' ' + city)}" target="_blank" rel="noopener">Google Maps</a>
      </div>
    `;

    L.marker([item.coords.lat, item.coords.lon])
      .bindPopup(popupHtml)
      .addTo(markersLayer);

    points.push([item.coords.lat, item.coords.lon]);
  });

  if (points.length > 1) {
    map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 16 });
  } else {
    map.setView([centerLat, centerLon], 14);
  }
}

const sorters = {
  completeness: (a, b) => b.score - a.score,
  name: (a, b) => a.name.localeCompare(b.name),
  distance: (a, b) => a.distance - b.distance
};

function dedupeAndEnrich(elements, lat, lon) {
  const seen = new Set();
  const out = [];
  for (const e of elements) {
    const t = e.tags || {};
    const name = t.name;
    if (!name) continue;
    const key = name.toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);

    const coords = e.lat !== undefined ? { lat: e.lat, lon: e.lon }
      : (e.center ? { lat: e.center.lat, lon: e.center.lon } : null);

    const item = {
      raw: e,
      tags: t,
      name,
      coords,
      distance: coords ? haversine(lat, lon, coords.lat, coords.lon) : Infinity
    };
    item.score = completenessScore(t);
    out.push(item);
  }
  return out;
}

function completenessScore(t) {
  let s = 0;
  if (t.website || t['contact:website']) s += 4;
  if (t.phone || t['contact:phone']) s += 1;
  if (t.cuisine) s += 1;
  if (t['addr:street']) s += 1;
  if (t.opening_hours) s += 1;
  if (t.michelin_stars) s += 20;
  if (t.stars) s += 3;
  return s;
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371; // km
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
            Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function card(item) {
  const t = item.tags;
  const name = escapeHtml(item.name);
  const cuisine = t.cuisine
    ? `<span class="cuisine">${escapeHtml(t.cuisine.replace(/_/g, ' ').replace(/;/g, ', '))}</span>`
    : '';

  const address = formatAddress(t);

  const hours = t.opening_hours
    ? `<div class="hours">${escapeHtml(t.opening_hours)}</div>`
    : '';

  const priceRange = t['price:range'] || t.price_range || t.price || '';
  const priceLine = priceRange
    ? `<div class="price">Price tier: <strong>${escapeHtml(priceRange)}</strong></div>`
    : '';

  const takeaway = formatTakeaway(t);

  const badges = [];
  if (t.michelin_stars) badges.push(`<span class="badge michelin">Michelin ${escapeHtml(t.michelin_stars)}</span>`);
  if (t['diet:vegan'] === 'yes' || t['diet:vegan'] === 'only') badges.push('<span class="badge diet">Vegan</span>');
  if (t['diet:vegetarian'] === 'yes' || t['diet:vegetarian'] === 'only') badges.push('<span class="badge diet">Vegetarian</span>');
  if (t['diet:gluten_free'] === 'yes') badges.push('<span class="badge diet">Gluten-free</span>');
  if (t['diet:halal'] === 'yes' || t['diet:halal'] === 'only') badges.push('<span class="badge diet">Halal</span>');
  if (t['diet:kosher'] === 'yes' || t['diet:kosher'] === 'only') badges.push('<span class="badge diet">Kosher</span>');
  const badgesLine = badges.length ? `<div class="badges">${badges.join('')}</div>` : '';

  const dist = isFinite(item.distance)
    ? `<div class="distance"><strong>${item.distance < 1 ? Math.round(item.distance * 1000) + ' m' : item.distance.toFixed(1) + ' km'}</strong> away</div>`
    : '';

  const website = t.website || t['contact:website'];
  const phone = t.phone || t['contact:phone'];

  const actions = [];
  if (website) {
    actions.push(`<a class="website" href="${escapeAttr(normalizeUrl(website))}" target="_blank" rel="noopener">Website</a>`);
  }
  if (phone) {
    actions.push(`<a href="tel:${escapeAttr(phone)}">Call</a>`);
  }
  // Google search for "<name> <city> menu"
  const city = t['addr:city'] || '';
  const menuQuery = `${item.name} ${city} menu`.trim();
  actions.push(`<a class="menu" href="https://www.google.com/search?q=${encodeURIComponent(menuQuery)}" target="_blank" rel="noopener">Menu (Google)</a>`);

  // Maps deep-links
  if (item.coords) {
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.name + ' ' + city)}&query_place_id=&center=${item.coords.lat},${item.coords.lon}`;
    actions.push(`<a href="${mapsUrl}" target="_blank" rel="noopener">Google Maps</a>`);
    const osmUrl = `https://www.openstreetmap.org/?mlat=${item.coords.lat}&mlon=${item.coords.lon}#map=19/${item.coords.lat}/${item.coords.lon}`;
    actions.push(`<a href="${osmUrl}" target="_blank" rel="noopener">OSM</a>`);
  }

  return `
    <article class="card">
      <div class="card-head">
        <h2>${name}</h2>
      </div>
      <div class="row" style="gap:6px;align-items:center">
        ${cuisine}
        ${badgesLine}
      </div>
      ${address ? `<div class="address">${address}</div>` : ''}
      ${dist}
      ${hours}
      ${priceLine}
      ${takeaway}
      <div class="actions">
        ${actions.join('')}
      </div>
    </article>
  `;
}

function formatAddress(t) {
  const parts = [];
  if (t['addr:housenumber']) parts.push(t['addr:housenumber']);
  if (t['addr:street']) parts.push(t['addr:street']);
  const line1 = parts.join(' ');
  const line2 = [t['addr:city'], t['addr:postcode']].filter(Boolean).join(' ');
  const full = [line1, line2].filter(Boolean).join(', ');
  return escapeHtml(full);
}

function formatTakeaway(t) {
  const bits = [];
  if (t.takeaway === 'yes' || t.takeaway === 'only') bits.push('Takeaway');
  if (t.delivery === 'yes') bits.push('Delivery');
  if (t.outdoor_seating === 'yes') bits.push('Outdoor seating');
  if (t.reservation === 'required') bits.push('Reservation required');
  if (t.wheelchair === 'yes') bits.push('Wheelchair accessible');
  if (!bits.length) return '';
  return `<div class="takeaway">${escapeHtml(bits.join(' • '))}</div>`;
}

function normalizeUrl(u) {
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  return 'https://' + u;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
function escapeAttr(s) { return escapeHtml(s); }

// Friendly first-time hint
setStatus('Try "Tokyo Shibuya", "Paris 11e", "San Diego Little Italy", or click "Use my location".');
