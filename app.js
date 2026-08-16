// ─────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────

// Get a free Socrata app token at https://data.cityofnewyork.us/profile/app_tokens
// and paste it below. Unauthenticated requests work but rate-limit faster —
// fine for local dev, risky for a live demo.
const SOCRATA_APP_TOKEN = ""; // e.g. "abcd1234yourtoken"

const FOOD_SCRAP_ENDPOINT = "https://data.cityofnewyork.us/resource/if26-z6xq.json";
const ELECTRONICS_ENDPOINT = "https://data.cityofnewyork.us/resource/wshr-5vic.json";

// $limit=5000 to make sure we're not silently truncated (Socrata defaults to 1000 rows)
const QUERY_SUFFIX = "?$limit=5000";

const NYC_CENTER = [40.7128, -73.9560];
const NYC_ZOOM = 11;

// Fallback centers used when a borough has zero matching sites for the
// current category toggles, so fitBounds never runs on an empty set.
const BOROUGH_CENTERS = {
  Manhattan: [40.7831, -73.9712],
  Brooklyn: [40.6782, -73.9442],
  Queens: [40.7282, -73.7949],
  Bronx: [40.8448, -73.8648],
  "Staten Island": [40.5795, -74.1502],
};
const BOROUGH_FALLBACK_ZOOM = 12;

// ─────────────────────────────────────────────────────────
// STATE
// ─────────────────────────────────────────────────────────

let allSites = [];   // normalized array of {type, name, address, borough, lat, lng, ...}
let map;
let markerLayer;

// ─────────────────────────────────────────────────────────
// FETCH + NORMALIZE
// ─────────────────────────────────────────────────────────

function socrataFetch(url) {
  const headers = SOCRATA_APP_TOKEN ? { "X-App-Token": SOCRATA_APP_TOKEN } : {};
  return fetch(url, { headers }).then((res) => {
    if (!res.ok) throw new Error(`Request failed: ${res.status} ${url}`);
    return res.json();
  });
}

function normalizeFoodScrap(row) {
  const lat = parseFloat(row.latitude);
  const lng = parseFloat(row.longitude);
  if (isNaN(lat) || isNaN(lng)) return null;

  return {
    type: "food",
    name: row.food_scrap_drop_off_site || "Food scrap drop-off site",
    address: row.location || "",
    borough: row.borough || "",
    hours: row.operation_day_hours || "Hours not listed",
    openMonths: row.open_months || "",
    hostedBy: row.hosted_by || "",
    notes: row.notes || "",
    website: row.website || "",
    lat,
    lng,
  };
}

function normalizeElectronics(row) {
  const lat = parseFloat(row.latitude);
  const lng = parseFloat(row.longitude);
  if (isNaN(lat) || isNaN(lng)) return null;

  return {
    type: "electronics",
    name: row.dropoff_sitename || "Electronics drop-off site",
    address: row.address || "",
    borough: row.borough || "",
    hours: "Call ahead to confirm hours",
    zipcode: row.zipcode || "",
    lat,
    lng,
  };
}

async function loadAllSites() {
  const [foodRows, electronicsRows] = await Promise.all([
    socrataFetch(FOOD_SCRAP_ENDPOINT + QUERY_SUFFIX),
    socrataFetch(ELECTRONICS_ENDPOINT + QUERY_SUFFIX),
  ]);

  const food = foodRows.map(normalizeFoodScrap).filter(Boolean);
  const electronics = electronicsRows.map(normalizeElectronics).filter(Boolean);

  return [...food, ...electronics];
}

// ─────────────────────────────────────────────────────────
// MAP
// ─────────────────────────────────────────────────────────

function initMap() {
  map = L.map("map").setView(NYC_CENTER, NYC_ZOOM); // centered on NYC

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
  }).addTo(map);

  markerLayer = L.layerGroup().addTo(map);

  const legend = L.control({ position: "bottomleft" });
  legend.onAdd = function () {
    const div = L.DomUtil.create("div", "map-legend");
    div.innerHTML = `
      <div class="legend-item"><span class="legend-dot food"></span>Food Scraps</div>
      <div class="legend-item"><span class="legend-dot electronics"></span>Electronics</div>
    `;
    return div;
  };
  legend.addTo(map);
}

function iconFor(type) {
  const isFood = type === "food";
  const color = isFood ? "var(--compost-green)" : "var(--civic-blue)";
  return L.divIcon({
    className: "",
    html: `<div class="marker-pin" style="background:${color};"></div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

function ensureUrl(url) {
  if (!url) return null;
  const trimmed = String(url).trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function popupHtml(site) {
  if (site.type === "food") {
    const seasonality = site.openMonths || "Year-round";
    let html = `<strong>${site.name}</strong><br/>`;
    html += `Food scrap drop-off &middot; ${site.borough} &middot; ${seasonality}<br/>`;
    html += `${site.address}<br/>${site.hours}<br/>`;
    html += `Hosted by: ${site.hostedBy}`;
    if (site.notes) html += `<br/>${site.notes}`;
    const href = ensureUrl(site.website);
    if (href) html += `<br/><a href="${href}" target="_blank" rel="noopener">Website</a>`;
    return html;
  }

  return `<strong>${site.name}</strong><br/>Electronics drop-off &middot; ${site.borough}<br/>${site.address}`;
}

function renderMarkers(sites) {
  markerLayer.clearLayers();
  sites.forEach((site) => {
    const marker = L.marker([site.lat, site.lng], { icon: iconFor(site.type) });
    marker.bindPopup(popupHtml(site));
    marker.addTo(markerLayer);
  });
}

// ─────────────────────────────────────────────────────────
// RESULTS LIST
// ─────────────────────────────────────────────────────────

function foodCardHtml(site) {
  const seasonality = site.openMonths || "Year-round";
  let html = `
    <div class="card-row">
      <div class="card-icon food">🥦</div>
      <div class="card-main">
        <div class="card-name">${site.name}</div>
        <div class="card-address">${site.address}</div>
      </div>
    </div>
    <div class="card-tags">
      <span class="tag tag-borough">${site.borough}</span>
      <span class="tag tag-type food">Food Scraps</span>
      <span class="tag tag-season">${seasonality}</span>
    </div>
    <div class="card-hours">${site.hours}</div>
    <div class="card-hosted">Hosted by: ${site.hostedBy}</div>
  `;
  if (site.notes) html += `<div class="card-notes">${site.notes}</div>`;
  const href = ensureUrl(site.website);
  if (href) html += `<a class="card-website" href="${href}" target="_blank" rel="noopener">Website</a>`;
  return html;
}

function electronicsCardHtml(site) {
  return `
    <div class="card-row">
      <div class="card-icon electronics">💻</div>
      <div class="card-main">
        <div class="card-name">${site.name}</div>
        <div class="card-address">${site.address}</div>
      </div>
    </div>
    <div class="card-tags">
      <span class="tag tag-borough">${site.borough}</span>
      <span class="tag tag-type electronics">Electronics</span>
    </div>
  `;
}

function renderList(sites) {
  const countEl = document.getElementById("results-count");
  const listEl = document.getElementById("results-items");

  countEl.textContent = `${sites.length} site${sites.length === 1 ? "" : "s"} found`;
  listEl.innerHTML = "";

  sites.forEach((site) => {
    const li = document.createElement("li");
    li.className = "result-card";
    li.innerHTML = site.type === "food" ? foodCardHtml(site) : electronicsCardHtml(site);
    li.addEventListener("click", () => {
      map.setView([site.lat, site.lng], 15);
      L.popup().setLatLng([site.lat, site.lng]).setContent(popupHtml(site)).openOn(map);
    });
    listEl.appendChild(li);
  });
}

// ─────────────────────────────────────────────────────────
// FILTERING
// ─────────────────────────────────────────────────────────

function getFilteredSites() {
  const borough = document.getElementById("borough-select").value;
  const showFood = document.getElementById("toggle-food").checked;
  const showElectronics = document.getElementById("toggle-electronics").checked;
  const search = document.getElementById("search-input").value.trim().toLowerCase();

  return allSites.filter((site) => {
    if (site.type === "food" && !showFood) return false;
    if (site.type === "electronics" && !showElectronics) return false;
    if (borough !== "all" && site.borough !== borough) return false;
    if (search) {
      const haystack = `${site.name} ${site.address}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

function applyFilters() {
  const filtered = getFilteredSites();
  renderMarkers(filtered);
  renderList(filtered);
  return filtered;
}

// Recenters/zooms the map to the given borough's filtered sites. Falls back
// to the borough's general center point when there are no matching sites
// (e.g. a category toggle excludes everything in that borough), since
// fitBounds throws on an empty set of coordinates.
function updateMapView(borough, filteredSites) {
  if (borough === "all") {
    map.setView(NYC_CENTER, NYC_ZOOM);
    return;
  }

  if (filteredSites.length === 0) {
    const fallbackCenter = BOROUGH_CENTERS[borough] || NYC_CENTER;
    map.setView(fallbackCenter, BOROUGH_FALLBACK_ZOOM);
    return;
  }

  const bounds = L.latLngBounds(filteredSites.map((site) => [site.lat, site.lng]));
  map.fitBounds(bounds, { padding: [40, 40] });
}

function onBoroughChange() {
  const filtered = applyFilters();
  const borough = document.getElementById("borough-select").value;
  updateMapView(borough, filtered);
}

// ─────────────────────────────────────────────────────────
// INIT
// ─────────────────────────────────────────────────────────

function wireUpControls() {
  document.getElementById("borough-select").addEventListener("change", onBoroughChange);
  document.getElementById("toggle-food").addEventListener("change", applyFilters);
  document.getElementById("toggle-electronics").addEventListener("change", applyFilters);
  document.getElementById("search-input").addEventListener("input", applyFilters);
}

async function init() {
  initMap();
  wireUpControls();

  try {
    allSites = await loadAllSites();
    // Log raw website values for the first 20 food sites with non-empty website
    const foodWithWeb = allSites
      .filter((s) => s.type === "food" && s.website && String(s.website).trim())
      .slice(0, 20);
    console.group("First 20 food site.website raw values");
    foodWithWeb.forEach((s, i) => console.log(`${i + 1}:`, s.website));
    console.groupEnd();
    applyFilters();
  } catch (err) {
    console.error(err);
    document.getElementById("results-count").textContent =
      "Couldn't load site data — check the console for details.";
  }
}

init();
