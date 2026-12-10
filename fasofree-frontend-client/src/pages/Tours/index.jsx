import { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  ChevronRight,
  MapPin,
  Navigation,
  Package,
  Store,
} from "lucide-react";
import { Link } from "react-router-dom";
import { apiFetch } from "../../services/api";
import useAuthStore from "../../store/authStore";
import GoogleMapCanvas from "../../components/GoogleMapCanvas";
import TourForm from "./TourForm";
import { directions, displayDate } from "./TourMap";
import "./tours.css";

const statusLabels = {
  requested: "En attente d’affectation",
  assigned: "Affectée",
  completed: "Terminée",
};
const smsLabels = {
  pending: "SMS en attente",
  sending: "SMS en cours",
  sent: "SMS envoyé",
  failed: "Échec SMS",
  disabled: "SMS désactivé",
};

function TourDetail({ tour, management, providers, canComplete, onChange }) {
  const [route, setRoute] = useState(null);
  const [providerId, setProviderId] = useState("");
  const [active, setActive] = useState("");
  const [error, setError] = useState("");
  const path = "/scheduled-tours/" + tour.id;
  async function run(action) {
    setError("");
    setActive(action);
    try {
      if (action === "route") {
        const result = await apiFetch(path + "/route");
        setRoute(result);
        if (!result?.path)
          setError(
            "Le tracé routier est indisponible. Les points GPS restent consultables.",
          );
      } else {
        await apiFetch(path + "/" + action, {
          method: "POST",
          body: action === "assign" ? { providerId } : undefined,
        });
        onChange();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setActive("");
    }
  }
  const order = route ? route.order.map((i) => tour.stops[i]) : tour.stops;
  const pickup = tour.pickup;
  const pins = [
    { position: pickup, label: "D" },
    ...order.map((stop, index) => ({
      position: stop,
      label: String(index + 1),
    })),
  ];
  return (
    <div className="tours-detail">
      <div className="tours-inline">
        <button
          type="button"
          className="tours-secondary"
          disabled={!!active}
          onClick={() => run("route")}
        >
          <Navigation size={16} />{" "}
          {active === "route"
            ? "Calcul en cours…"
            : "Calculer le trajet routier"}
        </button>
        {route && (
          <span role="status">
            {(route.distanceMeters / 1000).toFixed(1)} km ·{" "}
            {Math.ceil(route.durationSeconds / 60)} min · retour au dépôt inclus
          </span>
        )}
      </div>
      {route ? null : (
        <p>
          Les repères indiquent les arrêts. Calcule le trajet pour afficher
          l’ordre de passage et les heures estimées.
        </p>
      )}
      <GoogleMapCanvas
        className="tours-map"
        pins={pins}
        path={route?.path}
        fitKey={tour.id}
      />
      <div className="tours-stop">
        <div>
          <strong>Départ · {pickup.address}</strong>
          <p>{displayDate(tour.departureAt)}</p>
        </div>
        <a
          href={directions(pickup)}
          target="_blank"
          rel="noreferrer"
          className="tours-secondary"
        >
          Guider
        </a>
      </div>
      {order.map((stop, index) => {
        const receipt = tour.notices.find((item) => item.stopId === stop.id);
        const eta =
          route?.stops.find((item) => item.stopId === stop.id)?.etaAt ??
          receipt?.etaAt;
        return (
          <div className="tours-stop" key={stop.id}>
            <div>
              <strong>
                {index + 1}. {stop.name}
              </strong>
              <p>
                {stop.address} · {stop.lat.toFixed(5)}, {stop.lng.toFixed(5)}
              </p>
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
              {eta && <p>Remise estimée · {displayDate(eta)}</p>}
              {receipt?.positionConfirmedAt && (
                <p>Point confirmé par le destinataire</p>
              )}
              {receipt && <p>{smsLabels[receipt.sms]}</p>}
            </div>
            <div className="tours-stop-actions">
              <a
                className="tours-secondary"
                href={directions(stop)}
                target="_blank"
                rel="noreferrer"
              >
                <Navigation size={15} /> Guider
              </a>
              <a className="tours-secondary" href={"tel:" + stop.phone}>
                Appeler
              </a>
            </div>
          </div>
        );
      })}
      {management && tour.status === "requested" && (
        <div className="tours-fields tours-two">
          <label>
            Prestataire de livraison
            <select
              value={providerId}
              onChange={(event) => setProviderId(event.target.value)}
            >
              <option value="">Sélectionner</option>
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.fullName} ·{" "}
                  {provider.role === "agency" ? "Agence" : "Livreur"}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="tours-primary"
            disabled={!providerId || !!active}
            onClick={() => run("assign")}
          >
            {active === "assign"
              ? "Affectation en cours…"
              : "Affecter la tournée"}
          </button>
        </div>
      )}
      {canComplete && tour.status === "assigned" && (
        <button
          type="button"
          className="tours-secondary"
          disabled={!!active}
          onClick={() => run("complete")}
        >
          {active === "complete" ? "En cours…" : "Marquer la tournée terminée"}
        </button>
      )}
      {error && (
        <p className="tours-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default function Tours() {
  const { user, isAuthenticated } = useAuthStore();
  const role = user?.role?.toLowerCase();
  const management = ["admin", "super_admin"].includes(role);
  const sender = isAuthenticated && ["client", "business_admin"].includes(role);
  const [history, setHistory] = useState(null);
  const [providers, setProviders] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [view, setView] = useState("new");
  const [detailId, setDetailId] = useState(null);
  const refresh = useCallback(
    async (signal) => {
      setError("");
      try {
        const rows = await apiFetch("/scheduled-tours", { signal });
        setHistory(rows);
        if (management)
          setProviders(
            await apiFetch("/scheduled-tours/providers", { signal }),
          );
      } catch (err) {
        if (err.name !== "AbortError") setError(err.message);
      }
    },
    [management],
  );
  useEffect(() => {
    if (!isAuthenticated || !user?.id) return;
    const controller = new AbortController();
    setHistory(null);
    setProviders([]);
    void refresh(controller.signal);
    return () => controller.abort();
  }, [isAuthenticated, user?.id, refresh]);

  return (
    <section className="tours-page">
      <header className="tours-heading">
        <span>
          <CalendarClock size={17} /> Koliwa · Partenariats
        </span>
        <h1>
          {management
            ? "Pilotage des tournées"
            : sender || !isAuthenticated
              ? "Programmer une tournée"
              : "Vos tournées"}
        </h1>
        <p>
          {management
            ? "Consulte les demandes et confie chaque tournée à un prestataire."
            : "Organise plusieurs lots, répartis les colis et indique le point GPS de chaque destinataire."}
        </p>
      </header>
      {!isAuthenticated ? (
        <section className="tours-panel">
          <h2>Planifie tes livraisons à l’avance</h2>
          <p>
            Connecte-toi pour transmettre ta demande et retrouver l’historique
            des tournées.
          </p>
          <Link className="tours-primary" to="/auth?next=partenariats">
            Connexion client
          </Link>
          <Link to="/auth?mode=societe">Connexion société</Link>
        </section>
      ) : (
        <>
          {sender && (
            <div className="tours-selector" aria-label="Espace tournées">
              <button
                type="button"
                aria-pressed={view === "new"}
                onClick={() => setView("new")}
              >
                Nouvelle tournée
              </button>
              <button
                type="button"
                aria-pressed={view === "history"}
                onClick={() => {
                  setView("history");
                  refresh();
                }}
              >
                Mes tournées
              </button>
            </div>
          )}
          {sender && view === "new" ? (
            <TourForm
              onCreated={() => {
                setView("history");
                setNotice(
                  "Demande enregistrée. Les opérations Koliwa ont été prévenues.",
                );
                void refresh();
              }}
            />
          ) : (
            <section className="tours-panel">
              <div className="tours-inline">
                <h2>
                  <Package size={21} /> Tournées programmées
                </h2>
                <button
                  type="button"
                  className="tours-text"
                  onClick={() => refresh()}
                >
                  Actualiser
                </button>
              </div>
              {notice && <p role="status">{notice}</p>}
              {error && (
                <p role="alert" className="tours-error">
                  {error}
                </p>
              )}
              {!history && !error && (
                <p role="status">Chargement des tournées…</p>
              )}
              {history?.length === 0 && <p>Aucune tournée pour le moment.</p>}
              {history?.map((tour) => (
                <article
                  key={tour.id}
                  className="tours-item tours-history-item"
                >
                  <button
                    className="tours-row"
                    type="button"
                    aria-expanded={detailId === tour.id}
                    onClick={() =>
                      setDetailId(detailId === tour.id ? null : tour.id)
                    }
                  >
                    <span>
                      <strong>{tour.title}</strong>
                      <small>
                        {displayDate(tour.departureAt)} · {tour.lots.length}{" "}
                        lot(s) · {tour.stops.length} point(s) GPS
                      </small>
                    </span>
                    <span className="tours-status" data-status={tour.status}>
                      {statusLabels[tour.status]}
                    </span>
                  </button>
                  {detailId === tour.id && (
                    <TourDetail
                      tour={tour}
                      management={management}
                      providers={providers}
                      canComplete={management || tour.providerId === user?.id}
                      onChange={refresh}
                    />
                  )}
                </article>
              ))}
            </section>
          )}
        </>
      )}
      {(!isAuthenticated || role === "client") && (
        <section className="tours-partner">
          <Store size={25} />
          <div>
            <h2>Tu livres régulièrement pour ton commerce ?</h2>
            <p>Ouvre un espace commerçant Koliwa pour tes envois récurrents.</p>
          </div>
          <Link to="/register?pro=1" className="tours-secondary">
            Devenir partenaire <ChevronRight size={16} />
          </Link>
        </section>
      )}
    </section>
  );
}
