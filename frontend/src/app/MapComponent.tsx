"use client";

import React, { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';

// Typings matching parent schemas
interface ItineraryItem {
  id: string;
  day: number;
  title: string;
  description: string;
  time?: string;
  cost?: string;
  agentType?: string;
  lat?: number;
  lng?: number;
  rating?: string;
  distanceFromStation?: string;
  safety?: string;
  photoOverlay?: boolean;
}

interface MapComponentProps {
  itinerary: ItineraryItem[];
  selectedItemId: string | null;
  onCardSelect: (itemId: string) => void;
  showPhotoOverlay: boolean;
  showSafetyOverlay: boolean;
}

// Custom HTML Markers to avoid Leaflet default asset-loading 404 pathing bugs in bundlers
function getMarkerIcon(type?: string, isSelected?: boolean) {
  let color = 'bg-indigo-500';
  let emoji = '📍';

  switch (type) {
    case 'flight':
      color = 'bg-sky-500';
      emoji = '✈️';
      break;
    case 'hotel':
      color = 'bg-emerald-500';
      emoji = '🏨';
      break;
    case 'restaurant':
      color = 'bg-amber-500';
      emoji = '🍕';
      break;
    case 'shopping':
      color = 'bg-purple-500';
      emoji = '🛍️';
      break;
    case 'photo':
      color = 'bg-pink-500';
      emoji = '📸';
      break;
    case 'safety':
      color = 'bg-red-500';
      emoji = '🚨';
      break;
  }

  const borderClass = isSelected ? 'border-white border-4 scale-125 z-[1000]' : 'border-slate-900 border-2';

  return L.divIcon({
    className: 'custom-leaflet-icon',
    html: `
      <div class="flex items-center justify-center w-8 h-8 rounded-full ${color} ${borderClass} shadow-lg transition-transform duration-150 transform hover:scale-110">
        <span class="text-xs">${emoji}</span>
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  });
}

// Component to handle auto-panning and zoom adjustments smoothly on prop change
function MapController({ itinerary, selectedItemId }: { itinerary: ItineraryItem[], selectedItemId: string | null }) {
  const map = useMap();

  useEffect(() => {
    if (selectedItemId) {
      const selected = itinerary.find(item => item.id === selectedItemId);
      if (selected && selected.lat !== undefined && selected.lng !== undefined && !isNaN(Number(selected.lat)) && !isNaN(Number(selected.lng))) {
        map.flyTo([Number(selected.lat), Number(selected.lng)], 15, { duration: 1.5 });
      }
    } else if (itinerary.length > 0) {
      // Fit bounds of all valid markers on screen
      const validCoords = itinerary
        .filter(item => item.lat !== undefined && item.lng !== undefined && !isNaN(Number(item.lat)) && !isNaN(Number(item.lng)))
        .map(item => [Number(item.lat), Number(item.lng)] as [number, number]);

      if (validCoords.length > 0) {
        const bounds = L.latLngBounds(validCoords);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 13, duration: 1.2 });
      }
    }
  }, [selectedItemId, itinerary, map]);

  return null;
}

export default function MapComponent({
  itinerary,
  selectedItemId,
  onCardSelect,
  showPhotoOverlay,
  showSafetyOverlay
}: MapComponentProps) {
  const [routeCoords, setRouteCoords] = useState<{ [day: number]: [number, number][] }>({});
  const [hoveredStreetViewItem, setHoveredStreetViewItem] = useState<ItineraryItem | null>(null);

  // Filter items with strictly verified geographic coordinates to prevent Leaflet crash vulnerabilities
  const mappedItems = itinerary
    .filter(item => {
      if (item.lat === undefined || item.lng === undefined || item.lat === null || item.lng === null) return false;
      const latVal = Number(item.lat);
      const lngVal = Number(item.lng);
      return !isNaN(latVal) && !isNaN(lngVal) && latVal >= -90 && latVal <= 90 && lngVal >= -180 && lngVal <= 180;
    })
    .map(item => ({
      ...item,
      lat: Number(item.lat),
      lng: Number(item.lng)
    }));

  // Fetch routing polyline points dynamically with 500ms debouncing and active AbortController protection
  useEffect(() => {
    if (mappedItems.length < 2) {
      setRouteCoords({});
      return;
    }

    const abortController = new AbortController();

    const fetchTimer = setTimeout(async () => {
      const dayGroups: { [day: number]: ItineraryItem[] } = {};
      
      // Group coordinates by trip days
      mappedItems.forEach(item => {
        if (!dayGroups[item.day]) dayGroups[item.day] = [];
        dayGroups[item.day].push(item);
      });

      const newRoutes: { [day: number]: [number, number][] } = {};

      for (const dayStr of Object.keys(dayGroups)) {
        const day = Number(dayStr);
        const dayItems = dayGroups[day];
        if (dayItems.length < 2) continue;

        // Construct OSRM semicolon coordinates param (longitude first!)
        const coordsParam = dayItems.map(item => `${item.lng},${item.lat}`).join(';');
        const url = `https://router.project-osrm.org/route/v1/driving/${coordsParam}?overview=full&geometries=geojson`;

        try {
          const res = await fetch(url, { signal: abortController.signal });
          if (res.ok) {
            const data = await res.json();
            const coordinates = data.routes?.[0]?.geometry?.coordinates;
            if (coordinates) {
              // Convert back to [latitude, longitude] for Leaflet
              newRoutes[day] = coordinates.map((c: number[]) => [c[1], c[0]]);
            }
          }
        } catch (err: any) {
          if (err.name !== 'AbortError') {
            console.error(`OSRM Routing failed for Day ${day}:`, err);
          }
        }
      }
      setRouteCoords(newRoutes);
    }, 500); // 500ms debounce to filter fast updates

    return () => {
      clearTimeout(fetchTimer);
      abortController.abort();
    };
  }, [itinerary]);

  // Center on Tokyo as default if itinerary is empty
  const defaultCenter: [number, number] = [35.6895, 139.6917];

  // Map Routing line colors per day index to easily distinguish journeys
  const dayColors = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#3b82f6', '#ef4444'];

  return (
    <div className="relative w-full h-full min-h-[350px] rounded-2xl overflow-hidden border border-slate-800 shadow-inner">
      <MapContainer
        center={defaultCenter}
        zoom={12}
        className="w-full h-full bg-slate-950"
        zoomControl={false}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          className="map-tiles-dark"
        />

        <MapController itinerary={itinerary} selectedItemId={selectedItemId} />

        {/* Dynamic Route Polyline Drawing */}
        {Object.entries(routeCoords).map(([dayStr, coords]) => {
          const day = Number(dayStr);
          const color = dayColors[(day - 1) % dayColors.length];
          return (
            <Polyline
              key={day}
              positions={coords}
              color={color}
              weight={4}
              opacity={0.8}
              dashArray="6, 8"
            >
              <Popup>
                <div className="text-xs font-sans font-semibold text-slate-800">
                  🛣️ Day {day} Routing Path
                </div>
              </Popup>
            </Polyline>
          );
        })}

        {/* Dynamic Interactive Pin Dropping */}
        {mappedItems.map((item) => {
          // Hide photography overlays if photography layers toggle is off
          if (item.agentType === 'photo' && !showPhotoOverlay) return null;

          const isSelected = item.id === selectedItemId;

          return (
            <Marker
              key={item.id}
              position={[item.lat!, item.lng!]}
              icon={getMarkerIcon(item.agentType, isSelected)}
              eventHandlers={{
                click: () => onCardSelect(item.id),
                mouseover: () => setHoveredStreetViewItem(item),
                mouseout: () => setHoveredStreetViewItem(null)
              }}
            >
              <Popup>
                <div className="text-slate-800 font-sans p-1 max-w-[200px]">
                  <h4 className="font-bold text-sm text-indigo-950 leading-tight">{item.title}</h4>
                  <div className="flex items-center space-x-1.5 mt-1">
                    <span className="text-[10px] px-1.5 py-0.5 bg-indigo-100 text-indigo-700 rounded-full font-bold">
                      Day {item.day}
                    </span>
                    {item.rating && (
                      <span className="text-[10px] text-amber-600 font-semibold flex items-center">
                        ⭐ {item.rating}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 mt-1.5 leading-normal">{item.description}</p>
                  {item.cost && (
                    <div className="text-[10px] text-emerald-600 font-mono font-bold mt-1">
                      💰 {item.cost}
                    </div>
                  )}
                  {item.distanceFromStation && (
                    <div className="text-[9px] text-slate-500 mt-0.5">
                      🚇 {item.distanceFromStation}
                    </div>
                  )}
                  {item.safety && showSafetyOverlay && (
                    <div className="text-[9px] text-rose-500 font-bold mt-1 bg-rose-50 px-1 py-0.5 rounded">
                      ⚠️ Safety: {item.safety}
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          );
        })}

        {/* Auto fit & pan helper */}
        <MapController itinerary={itinerary} selectedItemId={selectedItemId} />
      </MapContainer>

      {/* Photography Hidden Overlays Controls Badge */}
      <div className="absolute top-4 left-4 z-[999] flex flex-col space-y-2">
        <div className="bg-slate-900/90 backdrop-blur border border-slate-800 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-300 shadow flex items-center space-x-2">
          <span className="w-2.5 h-2.5 bg-pink-500 rounded-full animate-ping" />
          <span>Photos: {showPhotoOverlay ? "Active Overlay" : "Hidden"}</span>
        </div>
        {showSafetyOverlay && (
          <div className="bg-rose-950/90 backdrop-blur border border-rose-800 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-300 shadow flex items-center space-x-2">
            <span className="w-2.5 h-2.5 bg-red-500 rounded-full" />
            <span>Safety: Heat Layer Enabled</span>
          </div>
        )}
      </div>

      {/* Street-level hover preview tooltip context (Street View overlay simulation) */}
      {hoveredStreetViewItem && hoveredStreetViewItem.lat !== undefined && hoveredStreetViewItem.lng !== undefined && (
        <div className="absolute bottom-4 right-4 z-[999] w-48 bg-slate-900/90 backdrop-blur border border-slate-800 p-2 rounded-xl shadow-2xl space-y-1.5 transition-all">
          <div className="text-[10px] font-bold text-sky-400 uppercase tracking-wider">🗺️ STREET PREVIEW</div>
          <div className="w-full h-24 bg-slate-950 rounded-lg overflow-hidden relative">
            {/* Direct Google Streetview static or highly realistic Leaflet placeholder simulation */}
            <div className="absolute inset-0 bg-cover bg-center flex items-end p-1.5 bg-[url('https://images.unsplash.com/photo-1540959733332-eab4deceeaf7?auto=format&fit=crop&w=200&q=80')]">
              <span className="text-[9px] bg-slate-950/80 px-1.5 py-0.5 rounded font-bold text-slate-100 truncate w-full">
                {hoveredStreetViewItem.title}
              </span>
            </div>
          </div>
          <div className="text-[9px] text-slate-400 font-mono">
            Coord: {hoveredStreetViewItem.lat.toFixed(4)}, {hoveredStreetViewItem.lng.toFixed(4)}
          </div>
        </div>
      )}
    </div>
  );
}
