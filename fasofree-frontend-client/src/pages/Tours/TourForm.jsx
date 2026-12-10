import { useState } from "react";
import { CalendarClock, MapPin, Package, Plus, Trash2 } from "lucide-react";
import { apiFetch } from "../../services/api";
import { PointPicker } from "./TourMap";

const blankPoint = () => ({ address: "", lat: "", lng: "" });
const blankStop = () => ({
  id: crypto.randomUUID(),
  name: "",
  phone: "",
  ...blankPoint(),
});
const blankLot = () => ({
  id: crypto.randomUUID(),
  name: "",
  quantity: "",
  weightKg: "",
  allocations: {},
});
const phone = (value) =>
  "+226" + value.replace(/\D/g, "").replace(/^226(?=\d{8}$)/, "");
const validPoint = ({ lat, lng }) =>
  Number.isFinite(lat) &&
  Math.abs(lat) <= 85 &&
  Number.isFinite(lng) &&
  Math.abs(lng) <= 180;

export default function TourForm({ onCreated }) {
  const [id, setId] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState("");
  const [departure, setDeparture] = useState("");
  const [pickup, setPickup] = useState(blankPoint);
  const [stops, setStops] = useState(() => [blankStop()]);
  const [lots, setLots] = useState(() => [blankLot()]);
  const [notify, setNotify] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function updateStop(id, values) {
    setStops((current) =>
      current.map((stop) => (stop.id === id ? { ...stop, ...values } : stop)),
    );
  }
  function removeStop(id) {
    setStops((current) => current.filter((stop) => stop.id !== id));
    setLots((current) =>
      current.map((lot) => {
        const { [id]: removed, ...allocations } = lot.allocations;
        return { ...lot, allocations };
      }),
    );
  }
  function updateLot(id, getValues) {
    setLots((current) =>
      current.map((lot) =>
        lot.id === id ? { ...lot, ...getValues(lot) } : lot,
      ),
    );
  }

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setError("");
    const date = new Date(departure + ":00Z");
    if (!departure || !Number.isFinite(+date) || +date <= Date.now())
      return setError("Choisis une date et une heure de départ à venir.");
    if (!validPoint(pickup))
      return setError("Choisis le point GPS du ramassage.");
    if (
      stops.some(
        (stop) => !validPoint(stop) || !/^\+226\d{8}$/.test(phone(stop.phone)),
      )
    ) {
      return setError(
        "Vérifie le numéro burkinabè et le point GPS de chaque destinataire.",
      );
    }
    const payload = lots.map(({ name, quantity, weightKg, allocations }) => ({
      name: name.trim(),
      quantity: Number(quantity),
      weightKg: Number(weightKg),
      allocations: Object.entries(allocations)
        .filter(([, count]) => Number(count) > 0)
        .map(([stopId, count]) => ({ stopId, quantity: Number(count) })),
    }));
    for (const lot of payload) {
      if (
        lot.allocations.reduce((sum, entry) => sum + entry.quantity, 0) !==
        lot.quantity
      ) {
        return setError(
          "Le nombre de colis attribués doit correspondre au total du lot « " +
            lot.name +
            " ».",
        );
      }
    }
    const assigned = new Set(
      payload.flatMap((lot) => lot.allocations.map((entry) => entry.stopId)),
    );
    if (assigned.size !== stops.length)
      return setError("Attribue au moins un colis à chaque destinataire.");
    setSaving(true);
    try {
      await apiFetch("/scheduled-tours", {
        method: "POST",
        body: {
          id,
          title: title.trim(),
          departureAt: date.toISOString(),
          pickup,
          stops: stops.map((stop) => ({ ...stop, phone: phone(stop.phone) })),
          lots: payload,
          notifyRecipients: notify,
        },
      });
      setId(crypto.randomUUID());
      setTitle("");
      setDeparture("");
      setPickup(blankPoint());
      setStops([blankStop()]);
      setLots([blankLot()]);
      setNotify(false);
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const total = lots.reduce((sum, lot) => sum + Number(lot.quantity), 0);
  const kg = lots.reduce((sum, lot) => sum + Number(lot.weightKg), 0);
  const num = new Intl.NumberFormat("fr-BF", { maximumFractionDigits: 2 });
  return (
    <form className="tours-form" onSubmit={submit}>
      <div className="tours-metrics">
        <div>
          <Package size={20} />
          <span>
            Charge prévue<strong>{num.format(total)} colis</strong>
          </span>
        </div>
        <div>
          <MapPin size={20} />
          <span>
            Arrêts distincts<strong>{stops.length} GPS</strong>
          </span>
        </div>
        <div>
          <span>
            {lots.length} {lots.length === 1 ? "lot" : "lots"}
            <strong>{num.format(kg)} kg</strong>
          </span>
        </div>
      </div>

      <section className="tours-panel">
        <h2>
          <CalendarClock size={20} /> Départ de la tournée
        </h2>
        <div className="tours-fields tours-two">
          <label>
            Nom de la tournée
            <input
              required
              maxLength={120}
              value={title}
              placeholder="Livraisons du samedi"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            Date et heure · Ouagadougou
            <input
              required
              type="datetime-local"
              value={departure}
              onChange={(e) => setDeparture(e.target.value)}
            />
          </label>
        </div>
        <label>
          Adresse ou repère de ramassage
          <input
            required
            maxLength={180}
            value={pickup.address}
            onChange={(e) => setPickup({ ...pickup, address: e.target.value })}
            placeholder="Boutique, quartier, repère"
          />
        </label>
        <PointPicker
          value={pickup}
          allowLocation
          onChange={(point) => setPickup({ ...pickup, ...point })}
        />
      </section>

      <section className="tours-panel">
        <h2>
          <MapPin size={20} /> Destinataires et points GPS
        </h2>
        <p>
          Ajoute une seule fiche par destinataire, même s’il reçoit des colis de
          plusieurs lots.
        </p>
        {stops.map((stop, index) => (
          <fieldset key={stop.id} className="tours-item">
            <legend>Point {index + 1}</legend>
            <div className="tours-fields tours-two">
              <label>
                Nom du destinataire
                <input
                  required
                  maxLength={100}
                  value={stop.name}
                  onChange={(e) =>
                    updateStop(stop.id, { name: e.target.value })
                  }
                />
              </label>
              <label>
                Téléphone
                <input
                  required
                  type="tel"
                  maxLength={20}
                  placeholder="+226"
                  value={stop.phone}
                  onChange={(e) =>
                    updateStop(stop.id, { phone: e.target.value })
                  }
                />
              </label>
            </div>
            <label>
              Adresse ou repère
              <input
                required
                maxLength={180}
                value={stop.address}
                onChange={(e) =>
                  updateStop(stop.id, { address: e.target.value })
                }
              />
            </label>
            <PointPicker
              value={stop}
              onChange={(point) => updateStop(stop.id, point)}
            />
            {stops.length > 1 && (
              <button
                type="button"
                className="tours-text"
                onClick={() => removeStop(stop.id)}
              >
                <Trash2 size={15} /> Retirer ce destinataire
              </button>
            )}
          </fieldset>
        ))}
        <button
          type="button"
          className="tours-add"
          disabled={stops.length >= 25}
          onClick={() => setStops([...stops, blankStop()])}
        >
          <Plus size={18} /> Ajouter un destinataire
        </button>
        {stops.length >= 25 && (
          <p>
            La limite de 25 arrêts est atteinte. Programme une deuxième tournée
            pour les autres destinataires.
          </p>
        )}
      </section>

      <section className="tours-panel">
        <h2>
          <Package size={20} /> Lots et répartition
        </h2>
        {lots.map((lot, index) => {
          const distributed = Object.values(lot.allocations).reduce(
            (sum, count) => sum + Number(count),
            0,
          );
          return (
            <fieldset key={lot.id} className="tours-item">
              <legend>Lot {index + 1}</legend>
              <label>
                Produits du lot
                <input
                  required
                  maxLength={100}
                  placeholder="Ex. tissus et accessoires"
                  value={lot.name}
                  onChange={(e) =>
                    updateLot(lot.id, () => ({ name: e.target.value }))
                  }
                />
              </label>
              <div className="tours-fields tours-two">
                <label>
                  Nombre de colis
                  <input
                    required
                    type="number"
                    min="1"
                    max="10000"
                    step="1"
                    value={lot.quantity}
                    onChange={(e) =>
                      updateLot(lot.id, () => ({ quantity: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Poids total (kg)
                  <input
                    required
                    type="number"
                    min="0.01"
                    max="30000"
                    step="0.01"
                    value={lot.weightKg}
                    onChange={(e) =>
                      updateLot(lot.id, () => ({ weightKg: e.target.value }))
                    }
                  />
                </label>
              </div>
              <p>
                <strong>
                  {distributed} / {lot.quantity || 0} colis attribués
                </strong>
              </p>
              <div className="tours-allocations">
                {stops.map((stop, stopIndex) => (
                  <label key={stop.id}>
                    <span>
                      {stop.name || "Destinataire " + (stopIndex + 1)}
                    </span>
                    <input
                      aria-label={
                        "Colis pour " +
                        (stop.name || "destinataire " + (stopIndex + 1))
                      }
                      type="number"
                      min="0"
                      max="10000"
                      step="1"
                      placeholder="0"
                      value={lot.allocations[stop.id] ?? ""}
                      onChange={(e) =>
                        updateLot(lot.id, (current) => ({
                          allocations: {
                            ...current.allocations,
                            [stop.id]: e.target.value,
                          },
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
              {lots.length > 1 && (
                <button
                  type="button"
                  className="tours-text"
                  onClick={() =>
                    setLots(lots.filter((item) => item.id !== lot.id))
                  }
                >
                  <Trash2 size={15} /> Retirer ce lot
                </button>
              )}
            </fieldset>
          );
        })}
        <button
          type="button"
          className="tours-add"
          disabled={lots.length >= 50}
          onClick={() => setLots([...lots, blankLot()])}
        >
          <Plus size={18} /> Ajouter un lot
        </button>
      </section>
      <label className="tours-panel tours-checkbox">
        <input
          type="checkbox"
          checked={notify}
          onChange={(e) => setNotify(e.target.checked)}
        />
        <span>
          <strong>Prévenir les destinataires par SMS</strong>
          <br />
          Chaque destinataire reçoit son créneau, s’il est calculé, et un lien
          pour confirmer sa position après affectation.
        </span>
      </label>
      {error && (
        <p role="alert" className="tours-error">
          {error}
        </p>
      )}
      <button className="tours-primary" disabled={saving}>
        {saving ? "Envoi en cours…" : "Envoyer la demande de tournée"}
      </button>
    </form>
  );
}
