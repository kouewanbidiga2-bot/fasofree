import { useCallback, useEffect, useRef, useState } from "react";
import Shell from "../components/Shell";
import { Empty, ErrorNote, Loading } from "../components/ui";
import { navigationUrl } from "../components/MissionMap";
import api from "../services/api";
import { loadGoogleMaps } from "../services/googleMaps";

const date = new Intl.DateTimeFormat("fr-BF", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Ouagadougou",
});
const formatDate = (value) => date.format(new Date(value));
const guide = ({ lat, lng }) =>
  navigationUrl({ latitude: lat, longitude: lng });

function RouteMap({ pickup, stops, path }) {
  const host = useRef(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let mounted = true;
    let remove;
    const fail = () => {
      if (mounted) setError(true);
    };
    window.addEventListener("koliwa-maps-auth-failure", fail);
    loadGoogleMaps()
      .then(async (maps) => {
        const [{ Map, Polyline }, { Marker }] = await Promise.all([
          maps.importLibrary("maps"),
          maps.importLibrary("marker"),
        ]);
        if (!mounted) return;
        const map = new Map(host.current, {
          center: pickup,
          zoom: 13,
          gestureHandling: "cooperative",
          streetViewControl: false,
          mapTypeControl: false,
        });
        const bounds = new maps.LatLngBounds();
        const markers = [pickup, ...stops].map(({ lat, lng }, i) => {
          const position = { lat, lng };
          bounds.extend(position);
          return new Marker({
            map,
            position,
            label: i ? String(i) : "D",
            clickable: false,
          });
        });
        if (!bounds.getSouthWest().equals(bounds.getNorthEast()))
          map.fitBounds(bounds, 35);
        const line =
          path &&
          new Polyline({ map, path, strokeColor: "#526c25", strokeWeight: 5 });
        remove = () => {
          markers.forEach((marker) => marker.setMap(null));
          line?.setMap(null);
        };
      })
      .catch(fail);
    return () => {
      mounted = false;
      window.removeEventListener("koliwa-maps-auth-failure", fail);
      remove?.();
    };
  }, [pickup, stops, path]);
  return (
    <>
      <div
        ref={host}
        aria-label="Carte des arrêts de livraison"
        style={{
          height: error ? 0 : 290,
          borderRadius: 12,
          overflow: "hidden",
        }}
      />
      {error && (
        <p className="muted">
          Carte indisponible. Les boutons Guider ouvrent Google Maps pour chaque
          arrêt.
        </p>
      )}
    </>
  );
}

function TourSheet({ tour, onChange }) {
  const [route, setRoute] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = "/scheduled-tours/" + tour.id;
  const stops = route
    ? route.order.map((index) => tour.stops[index])
    : tour.stops;
  async function act(action) {
    setBusy(true);
    setError("");
    try {
      if (action === "route") {
        const { data } = await api.get(path + "/route");
        setRoute(data?.path ? data : null);
        if (!data?.path) setError("Trajet routier indisponible.");
      } else {
        await api.post(path + "/complete");
        onChange();
      }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="row">
        <span>
          {tour.status === "completed" ? "Terminée" : "Programmée"} ·{" "}
          {formatDate(tour.departureAt)}
        </span>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => act("route")}
        >
          Calculer le trajet
        </button>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {route && (
        <p className="muted">
          {(route.distanceMeters / 1000).toFixed(1)} km ·{" "}
          {Math.ceil(route.durationSeconds / 60)} min, retour au dépôt inclus
        </p>
      )}
      <RouteMap pickup={tour.pickup} stops={stops} path={route?.path} />
      <div className="row">
        <span>Départ · {tour.pickup.address}</span>
        <a
          className="btn btn-ghost"
          href={guide(tour.pickup)}
          target="_blank"
          rel="noreferrer"
        >
          Guider
        </a>
      </div>
      {stops.map((stop, i) => {
        const receipt = tour.notices.find((item) => item.stopId === stop.id);
        const etaAt =
          route?.stops.find((item) => item.stopId === stop.id)?.etaAt ??
          receipt?.etaAt;
        return (
          <section className="card" key={stop.id}>
            <strong>
              {i + 1}. {stop.name}
            </strong>
            <p>{stop.address}</p>
            {etaAt && (
              <p className="muted">Remise estimée · {formatDate(etaAt)}</p>
            )}
            {receipt?.positionConfirmedAt && (
              <p className="muted">Point confirmé par le destinataire</p>
            )}
            {tour.lots.map((lot, lotIndex) => {
              const quantity = lot.allocations.find(
                (item) => item.stopId === stop.id,
              )?.quantity;
              return quantity ? (
                <p key={lotIndex}>
                  {quantity} colis · {lot.name}
                </p>
              ) : null;
            })}
            <div className="row">
              <a
                className="btn btn-ghost"
                href={guide(stop)}
                target="_blank"
                rel="noreferrer"
              >
                Guider
              </a>
              <a className="btn btn-ghost" href={"tel:" + stop.phone}>
                Appeler
              </a>
            </div>
          </section>
        );
      })}
      {tour.status === "assigned" && (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => act("complete")}
        >
          Marquer la tournée terminée
        </button>
      )}
    </div>
  );
}

export default function ScheduledTours() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const load = useCallback(async (signal) => {
    try {
      const { data } = await api.get("/scheduled-tours", { signal });
      setRows(data);
      setError("");
    } catch (failure) {
      if (!signal?.aborted) setError(failure.message);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  return (
    <Shell
      title="Tournées"
      kicker="Koliwa Pro"
      right={
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            setOpen(null);
            load();
          }}
        >
          Actualiser
        </button>
      }
    >
      <ErrorNote>{error}</ErrorNote>
      {!rows && !error && <Loading />}
      {rows?.length === 0 && <Empty title="Aucune tournée affectée" />}
      {rows?.map((tour) => (
        <article className="card" key={tour.id}>
          <button
            type="button"
            className="btn btn-ghost"
            aria-expanded={open === tour.id}
            onClick={() => setOpen(open === tour.id ? null : tour.id)}
          >
            {tour.title} · {tour.stops.length} arrêt(s)
          </button>
          {open === tour.id && <TourSheet tour={tour} onChange={load} />}
        </article>
      ))}
    </Shell>
  );
}
