import { useCallback, useEffect, useState } from "react";
import { Star } from "lucide-react";
import { request } from "../services";
import { useI18n } from "../i18n";

interface Worker {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  active: boolean;
  specialty_categories?: string[];
  team_name?: string | null;
  areas: string[];
  open_tasks: number;
  completed: number;
  sent_back: number;
  last_submitted_at: string | null;
  avg_rating?: number | null;
  review_count?: number;
}

/** Admin page: field workers, their category specialties, workload, and citizen ratings. */
export function Workers() {
  const { t, locale } = useI18n();
  const [workers, setWorkers] = useState<Worker[] | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setWorkers(await request("/api/v1/admin/workers"));
    } catch (e: any) {
      setError(e?.message || t("workers.error"));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const added: Worker = await request("/api/v1/admin/workers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), phone }),
      });
      setName("");
      setPhone("");
      setMessage(t("workers.added", { name: added.name }));
      void load();
    } catch (e: any) {
      setMessage(e?.message || t("workers.error"));
    } finally {
      setSaving(false);
    }
  }

  async function toggle(worker: Worker) {
    try {
      await request(`/api/v1/admin/workers/${worker.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !worker.active }),
      });
      void load();
    } catch (e: any) {
      setMessage(e?.message || t("workers.error"));
    }
  }

  return (
    <>
      <div className="page-heading">
        <h1>{t("page.Workers.h")}</h1>
        <p>{t("page.Workers.p")}</p>
      </div>

      <form className="card audit-filters" onSubmit={add}>
        <label>
          <span className="field-label">{t("workers.name")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={100} required />
        </label>
        <label>
          <span className="field-label">{t("workers.phone")}</span>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="98765 43210"
            required
          />
        </label>
        <button className="primary" type="submit" disabled={saving}>
          {t("workers.add")}
        </button>
        {message && (
          <p role="status" className="field-hint" style={{ gridColumn: "1 / -1", margin: 0 }}>
            {message}
          </p>
        )}
      </form>

      {error && <p role="alert">{error}</p>}
      <div className="card audit-table-wrap">
        <table className="audit-table">
          <thead>
            <tr>
              <th>{t("workers.name")}</th>
              <th>{t("workers.specialty")}</th>
              <th>{t("workers.phone")}</th>
              <th>{t("workers.open")}</th>
              <th>{t("workers.completed")}</th>
              <th>{t("workers.rating")}</th>
              <th>{t("workers.last")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(workers ?? []).map((w) => (
              <tr key={w.id} className={w.active ? "" : "inactive-row"}>
                <td>
                  <strong>{w.name}</strong>
                  {w.team_name && <div className="muted" style={{ fontSize: "12px" }}>{w.team_name}</div>}
                </td>
                <td>
                  {w.specialty_categories && w.specialty_categories.length > 0
                    ? w.specialty_categories.map((c) => t(`issue.${c}` as any)).join(", ")
                    : t("workers.allCategories")}
                </td>
                <td>{w.phone ?? w.email ?? "—"}</td>
                <td>{w.open_tasks}</td>
                <td>{w.completed}</td>
                <td>
                  {w.avg_rating != null ? (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Star size={13} fill="currentColor" /> {w.avg_rating.toFixed(1)} ({w.review_count ?? 0})
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{w.last_submitted_at ? new Date(w.last_submitted_at).toLocaleDateString(locale) : "—"}</td>
                <td>
                  <button type="button" className="link-button" onClick={() => toggle(w)}>
                    {w.active ? t("workers.deactivate") : t("workers.reactivate")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {workers && workers.length === 0 && <p className="audit-empty">{t("workers.empty")}</p>}
        {!workers && !error && <p className="audit-empty">{t("audit.loading")}</p>}
      </div>
    </>
  );
}
