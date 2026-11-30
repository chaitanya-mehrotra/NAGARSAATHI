import { CalendarClock, ChevronRight, ClipboardCheck, ListTodo, MapPin, RefreshCw } from "lucide-react";
import { request } from "../../api";
import { relative, useI18n } from "../../i18n";
import { Empty, ErrorNote, PriorityChip, Screen, Spinner, StatusChip, useLoad } from "../../components/ui";
import type { WorkTask } from "./types";

export function TaskCard({ task, onOpen }: { task: WorkTask; onOpen: () => void }) {
  const { t, locale } = useI18n();
  const overdue = task.due_at && Date.parse(task.due_at) < Date.now() && task.status !== "resolved";
  return (
    <button className="card task" onClick={onOpen}>
      <div className="row-between">
        <strong>{t(`cat.${task.category}`)}</strong>
        <StatusChip status={task.status} />
      </div>
      {task.headline && <p className="clamp">{task.headline}</p>}
      <p className="meta">
        <MapPin size={13} /> {task.address || task.area_name || task.area_code} · {task.public_reference}
      </p>
      <div className="row-between">
        <div className="chip-row">
          <PriorityChip band={task.priority?.band} />
          {task.report_count > 1 && (
            <span className="chip chip-muted">{t("tasks.reports", { n: task.report_count })}</span>
          )}
        </div>
        {task.due_at && task.status !== "resolved" && (
          <span className={`meta ${overdue ? "bad" : ""}`}>
            <CalendarClock size={13} />{" "}
            {overdue ? t("tasks.overdue") : t("tasks.due", { when: relative(task.due_at, locale) })}
          </span>
        )}
        <ChevronRight size={18} className="muted" />
      </div>
    </button>
  );
}

export function TaskList({ scope, onOpen }: { scope: "active" | "done"; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const list = useLoad(
    (signal) => request<WorkTask[]>(`/api/v1/work?scope=${scope}`, { signal }),
    [scope],
  );
  const title = scope === "active" ? t("tasks.title") : t("done.title");
  return (
    <Screen
      title={title}
      action={
        <button className="icon-btn" onClick={list.reload} aria-label={t("retry")}>
          <RefreshCw size={20} className={list.loading ? "spin" : ""} />
        </button>
      }
    >
      {list.loading && !list.data ? (
        <Spinner />
      ) : list.error ? (
        <ErrorNote error={list.error} onRetry={list.reload} />
      ) : !list.data?.length ? (
        <Empty
          icon={scope === "active" ? <ListTodo size={32} /> : <ClipboardCheck size={32} />}
          text={scope === "active" ? t("tasks.empty") : t("done.empty")}
        />
      ) : (
        list.data.map((task) => <TaskCard key={task.id} task={task} onOpen={() => onOpen(task.id)} />)
      )}
    </Screen>
  );
}
