import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { apiFetch } from "../../services/api";
import { displayDate, PointPicker } from "./TourMap";
import "./tours.css";

export default function TourRecipient() {
  const token = window.location.hash.slice(1);
  const endpoint = "/scheduled-delivery/point";
  const [delivery, setDelivery] = useState(null);
  const [position, setPosition] = useState(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
      setError("Ce lien de livraison est invalide.");
      return;
    }
    const controller = new AbortController();
    apiFetch(endpoint, {
      signal: controller.signal,
      method: "POST",
      body: { token },
    })
      .then((data) => {
        setDelivery(data);
        setPosition(data.position);
      })
      .catch((err) => {
        if (err.name !== "AbortError") setError(err.message);
      });
    return () => controller.abort();
  }, [endpoint, token]);

  async function save(event) {
    event.preventDefault();
    if (
      busy ||
      !Number.isFinite(position?.lat) ||
      !Number.isFinite(position?.lng)
    )
      return;
    setBusy(true);
    setResult("");
    setError("");
    try {
      await apiFetch(endpoint, {
        method: "PATCH",
        body: { ...position, token },
      });
      if (
        position.lat !== delivery.position.lat ||
        position.lng !== delivery.position.lng
      ) {
        setDelivery({ ...delivery, position, etaAt: null });
      }
      setResult("Point GPS transmis au prestataire.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="tours-page">
      <header className="tours-heading">
        <span>
          <MapPin size={17} /> Koliwa
        </span>
        <h1>Confirmer ton point de livraison</h1>
      </header>
      {!delivery && !error && <p role="status">Chargement de ton point GPS…</p>}
      {delivery && (
        <form className="tours-panel" onSubmit={save}>
          <p>
            {delivery.etaAt
              ? "Remise estimée · " + displayDate(delivery.etaAt)
              : "Départ prévu · " + displayDate(delivery.departureAt)}
          </p>
          <p>
            {delivery.positionConfirmedAt
              ? "Ton point a déjà été confirmé. Tu peux encore le modifier si nécessaire."
              : "Si tu es sur place, utilise ta position. Tu peux aussi placer le repère sur la carte."}
          </p>
          <PointPicker allowLocation value={position} onChange={setPosition} />
          <button
            className="tours-primary"
            disabled={
              busy ||
              !Number.isFinite(position?.lat) ||
              !Number.isFinite(position?.lng)
            }
          >
            {busy ? "Enregistrement…" : "Confirmer la position"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="tours-error">
          {error}
        </p>
      )}
      {result && (
        <p role="status" className="tours-panel">
          {result}
        </p>
      )}
    </main>
  );
}
