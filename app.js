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
    neighborhood: row.ntaname || "",
    appIos: row.app_ios || "",
    appAndroid: row.app_android || "",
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
    neighborhood: row.ntaname || "",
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

function detailCardHtml(site) {
  const isFood = site.type === "food";
  const categoryClass = isFood ? "food" : "electronics";
  const categoryLabel = isFood ? "Food Scraps" : "Electronics";

  let html = `
    <div class="detail-topbar">
      <button type="button" class="detail-back">&larr; Back to results</button>
      <button type="button" class="detail-close" aria-label="Close">&times;</button>
    </div>
    <h2 class="detail-name">${site.name}</h2>
    <p class="detail-address">${site.address}</p>
    <div class="detail-tags">
      <span class="tag tag-borough">${site.borough}</span>
      <span class="tag tag-type ${categoryClass}">${categoryLabel}</span>
  `;
  if (!isFood && site.zipcode) {
    html += `<span class="tag tag-zip">ZIP ${site.zipcode}</span>`;
  }
  html += `</div><div class="detail-divider"></div>`;

  if (isFood) {
    html += `
      <div class="detail-rows">
        <div class="detail-row">
          <span class="detail-row-icon">🕐</span>
          <div>
            <div class="detail-row-label">Hours</div>
            <div class="detail-row-value">${site.hours}</div>
          </div>
        </div>
        <div class="detail-row">
          <span class="detail-row-icon">📅</span>
          <div>
            <div class="detail-row-label">Open Months</div>
            <div class="detail-row-value">${site.openMonths || "Year-round"}</div>
          </div>
        </div>
        <div class="detail-row">
          <span class="detail-row-icon">👤</span>
          <div>
            <div class="detail-row-label">Hosted By</div>
            <div class="detail-row-value">${site.hostedBy}</div>
          </div>
        </div>
    `;

    const iosHref = ensureUrl(site.appIos);
    const androidHref = ensureUrl(site.appAndroid);
    if (iosHref || androidHref) {
      html += `
        <div class="detail-row">
          <span class="detail-row-icon">📱</span>
          <div>
            <div class="detail-row-label">Download Mobile App</div>
            <div class="detail-row-value detail-app-links">
              ${iosHref ? `<a class="detail-app-link" href="${iosHref}" target="_blank" rel="noopener">App iOS</a>` : ""}
              ${androidHref ? `<a class="detail-app-link" href="${androidHref}" target="_blank" rel="noopener">App Android</a>` : ""}
            </div>
          </div>
        </div>
      `;
    }

    html += `
      </div>
    `;
    if (site.notes) {
      html += `<div class="detail-callout"><span class="detail-callout-icon">&#9432;</span><span>${site.notes}</span></div>`;
    }
  }

  if (site.neighborhood) {
    html += `
      <div class="detail-row detail-neighborhood">
        <span class="detail-row-icon">📍</span>
        <div>
          <div class="detail-row-label">Neighborhood</div>
          <div class="detail-row-value">${site.neighborhood}</div>
        </div>
      </div>
    `;
  }

  const directionsHref = `https://www.google.com/maps/dir/?api=1&destination=${site.lat},${site.lng}`;
  html += `<div class="detail-footer">`;
  html += `<a class="detail-btn detail-btn-primary" href="${directionsHref}" target="_blank" rel="noopener">Get Directions</a>`;
  if (isFood) {
    const href = ensureUrl(site.website);
    if (href) {
      html += `<a class="detail-btn detail-btn-secondary" href="${href}" target="_blank" rel="noopener">Visit Website ↗</a>`;
    }
  }
  html += `</div>`;

  return html;
}

function openDetailCard(site) {
  const listView = document.getElementById("list-view");
  const detailView = document.getElementById("detail-view");
  const resultsList = document.getElementById("results-list");

  detailView.innerHTML = detailCardHtml(site);
  listView.hidden = true;
  detailView.hidden = false;
  resultsList.scrollTop = 0;
  resultsList.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeDetailCard() {
  document.getElementById("detail-view").hidden = true;
  document.getElementById("list-view").hidden = false;
}

function wireUpDetailCard() {
  const detailView = document.getElementById("detail-view");

  detailView.addEventListener("click", (e) => {
    if (e.target.closest(".detail-back") || e.target.closest(".detail-close")) {
      closeDetailCard();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !detailView.hidden) closeDetailCard();
  });
}

function renderMarkers(sites) {
  markerLayer.clearLayers();
  sites.forEach((site) => {
    const marker = L.marker([site.lat, site.lng], { icon: iconFor(site.type) });
    marker.on("click", () => openDetailCard(site));
    marker.addTo(markerLayer);
  });
}

// ─────────────────────────────────────────────────────────
// RESULTS LIST
// ─────────────────────────────────────────────────────────

function resultCardHtml(site) {
  const isFood = site.type === "food";
  const categoryClass = isFood ? "food" : "electronics";
  const categoryLabel = isFood ? "Food Scraps" : "Electronics";
  const emoji = isFood ? "🥦" : "💻";

  return `
    <div class="card-row">
      <div class="card-icon ${categoryClass}">${emoji}</div>
      <div class="card-main">
        <div class="card-name">${site.name}</div>
        <div class="card-tags">
          <span class="tag tag-borough">${site.borough}</span>
          <span class="tag tag-type ${categoryClass}">${categoryLabel}</span>
        </div>
      </div>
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
    li.innerHTML = resultCardHtml(site);
    li.addEventListener("click", () => {
      map.setView([site.lat, site.lng], 15);
      openDetailCard(site);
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
  wireUpDetailCard();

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
