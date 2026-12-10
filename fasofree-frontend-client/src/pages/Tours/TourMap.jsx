import { useState } from "react";
import { LocateFixed, MapPin } from "lucide-react";
import GoogleMapCanvas from "../../components/GoogleMapCanvas";
import GooglePlacePicker from "../P2PDelivery/GooglePlacePicker";

const dateLabel = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Ouagadougou",
});
export const displayDate = (value) => dateLabel.format(new Date(value));

export function PointPicker({ value, onChange, allowLocation = false }) {
  const [open, setOpen] = useState(false);
  const [map, setMap] = useState(null);
  const [error, setError] = useState("");
  const ready = value.lat !== "" && value.lng !== "";
  function locate() {
    setOpen(true);
    setError("");
    if (!navigator.geolocation) {
      setError("Utilise la carte ou saisis les coordonnées.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        onChange({ lat: coords.latitude, lng: coords.longitude });
      },
      () =>
        setError(
          "Position indisponible. Autorise la localisation ou choisis le point sur la carte.",
        ),
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      },
    );
  }

  return (
    <div className="tours-point">
      <div className="tours-inline">
        <button
          type="button"
          className="tours-secondary"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          <MapPin size={17} />{" "}
          {open
            ? "Fermer la carte"
            : ready
              ? "Modifier le point GPS"
              : "Choisir le point sur la carte"}
        </button>
        {allowLocation && (
          <button type="button" className="tours-secondary" onClick={locate}>
            <LocateFixed size={17} /> Ma position
          </button>
        )}
      </div>
      {error && <p role="status">{error}</p>}
      {open && (
        <>
          <GooglePlacePicker map={map} onPosition={onChange} />
          <GoogleMapCanvas
            className="tours-map"
            center={ready ? value : undefined}
            zoom={16}
            onPick={onChange}
            onReady={setMap}
            pins={ready ? [{ position: value }] : []}
          />
        </>
      )}
      <details open={!ready && open ? true : undefined}>
        <summary>
          {ready
            ? [value.lat, value.lng].map((v) => Number(v).toFixed(5)).join(", ")
            : "Saisir la latitude et la longitude"}
        </summary>
        <div className="tours-fields tours-two">
          <label>
            Latitude
            <input
              type="number"
              step="any"
              min="-85"
              max="85"
              value={value.lat}
              onChange={(e) =>
                onChange({
                  ...value,
                  lat: e.target.value === "" ? "" : e.target.valueAsNumber,
                })
              }
            />
          </label>
          <label>
            Longitude
            <input
              type="number"
              step="any"
              min="-180"
              max="180"
              value={value.lng}
              onChange={(e) =>
                onChange({
                  ...value,
                  lng: e.target.value === "" ? "" : e.target.valueAsNumber,
                })
              }
            />
          </label>
        </div>
      </details>
    </div>
  );
}

export function directions(point) {
  return (
    "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" +
    encodeURIComponent(point.lat + "," + point.lng)
  );
}
