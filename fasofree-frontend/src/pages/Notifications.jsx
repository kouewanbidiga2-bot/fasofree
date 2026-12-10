import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Shell from "../components/Shell";
import { Empty, ErrorNote, Loading } from "../components/ui";
import api from "../services/api";
import { missionSoundEnabled, setMissionSound } from "../services/missionSound";

const insideApp =
  /^\/(?:missions(?:\/[0-9a-f-]{36})?|compte|gains|tournees)(?:\?[^#]*)?$/i;

export default function Notifications() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [sound, setSound] = useState(missionSoundEnabled);
  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/notifications?limit=30");
      setItems(Array.isArray(data?.items) ? data.items : []);
      setError(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 15000);
    return () => clearInterval(timer);
  }, [load]);
  async function mark(id) {
    try {
      await api.patch(
        id
          ? "/notifications/" + encodeURIComponent(id) + "/read"
          : "/notifications/read-all",
      );
      await load();
    } catch (failure) {
      setError(failure.message);
    }
  }
  return (
    <Shell title="Notifications">
      <section className="card">
        <label className="btn btn-ghost">
          <input
            type="checkbox"
            checked={sound}
            onChange={(event) => {
              setSound(event.target.checked);
              void setMissionSound(event.target.checked);
            }}
          />
          Son des nouvelles missions
        </label>
        {items.some((item) => !item.isRead) && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => mark()}
          >
            Tout marquer comme lu
          </button>
        )}
      </section>
      <ErrorNote>{error}</ErrorNote>
      {loading ? (
        <Loading />
      ) : !items.length ? (
        <Empty title="Aucune notification" />
      ) : (
        items.map((item) => (
          <article className="card" key={item.id}>
            <small>
              {new Date(item.createdAt).toLocaleString("fr-BF", {
                timeZone: "Africa/Ouagadougou",
                dateStyle: "short",
                timeStyle: "short",
              })}
            </small>
            <h2>{item.title}</h2>
            <p>{item.body}</p>
            {insideApp.test(item.actionUrl || "") && (
              <Link className="btn btn-ghost" to={item.actionUrl}>
                Ouvrir
              </Link>
            )}
            {!item.isRead && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => mark(item.id)}
              >
                Marquer comme lue
              </button>
            )}
          </article>
        ))
      )}
    </Shell>
  );
}
