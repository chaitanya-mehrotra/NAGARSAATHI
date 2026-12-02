import { useEffect, useState, type ReactNode } from "react";
import { App as NativeApp } from "@capacitor/app";
import { ClipboardCheck, ClipboardList, ListTodo, MapPin, PlusCircle, UserRound } from "lucide-react";
import { refreshMe } from "./auth";
import { useI18n } from "./i18n";
import { isNative } from "./native";
import { isWorker, useSession } from "./session";
import { Login } from "./screens/Login";
import { CitizenProfile } from "./screens/Profile";
import { Report } from "./screens/citizen/Report";
import { MyComplaints, Nearby } from "./screens/citizen/Complaints";
import { TaskList } from "./screens/worker/Tasks";
import { TaskDetail } from "./screens/worker/TaskDetail";
import { WorkerProfile } from "./screens/worker/WorkerProfile";

interface Tab<T extends string> {
  id: T;
  label: string;
  icon: ReactNode;
}

function TabBar<T extends string>({ tabs, active, onChange }: { tabs: Tab<T>[]; active: T; onChange: (id: T) => void }) {
  return (
    <nav className="tabbar" aria-label="Main">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          className={active === tab.id ? "active" : ""}
          aria-current={active === tab.id ? "page" : undefined}
          onClick={() => onChange(tab.id)}
        >
          {tab.icon}
          <span>{tab.label}</span>
        </button>
      ))}
    </nav>
  );
}

/** Android's back button: go back inside the app before closing it. */
function useBackButton(handler: () => boolean) {
  useEffect(() => {
    if (!isNative()) return;
    const listener = NativeApp.addListener("backButton", () => {
      if (!handler()) void NativeApp.exitApp();
    });
    return () => {
      void listener.then((l) => l.remove());
    };
  }, [handler]);
}

type CitizenTab = "report" | "mine" | "nearby" | "profile";

function CitizenApp() {
  const { t } = useI18n();
  const [tab, setTab] = useState<CitizenTab>("report");
  useBackButton(() => {
    if (tab === "report") return false;
    setTab("report");
    return true;
  });
  return (
    <div className="shell">
      <main className="shell-main">
        {tab === "report" && <Report onViewMine={() => setTab("mine")} />}
        {tab === "mine" && <MyComplaints onReport={() => setTab("report")} />}
        {tab === "nearby" && <Nearby />}
        {tab === "profile" && <CitizenProfile />}
      </main>
      <TabBar<CitizenTab>
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "report", label: t("tab.report"), icon: <PlusCircle size={22} /> },
          { id: "mine", label: t("tab.mine"), icon: <ClipboardList size={22} /> },
          { id: "nearby", label: t("tab.nearby"), icon: <MapPin size={22} /> },
          { id: "profile", label: t("tab.profile"), icon: <UserRound size={22} /> },
        ]}
      />
    </div>
  );
}

type WorkerTab = "tasks" | "done" | "profile";

function WorkerApp() {
  const { t } = useI18n();
  const [tab, setTab] = useState<WorkerTab>("tasks");
  const [open, setOpen] = useState<string | null>(null);
  useBackButton(() => {
    if (open) {
      setOpen(null);
      return true;
    }
    if (tab !== "tasks") {
      setTab("tasks");
      return true;
    }
    return false;
  });
  return (
    <div className="shell">
      <main className="shell-main">
        {open ? (
          <TaskDetail id={open} onBack={() => setOpen(null)} />
        ) : (
          <>
            {tab === "tasks" && <TaskList scope="active" onOpen={setOpen} />}
            {tab === "done" && <TaskList scope="done" onOpen={setOpen} />}
            {tab === "profile" && <WorkerProfile />}
          </>
        )}
      </main>
      <TabBar<WorkerTab>
        active={tab}
        onChange={(next) => {
          setOpen(null);
          setTab(next);
        }}
        tabs={[
          { id: "tasks", label: t("tab.tasks"), icon: <ListTodo size={22} /> },
          { id: "done", label: t("tab.done"), icon: <ClipboardCheck size={22} /> },
          { id: "profile", label: t("tab.profile"), icon: <UserRound size={22} /> },
        ]}
      />
    </div>
  );
}

export function App() {
  const { token, user } = useSession();
  useEffect(() => {
    // Pick up role changes (for example, an admin making this account a field worker).
    if (token) refreshMe().catch(() => {});
  }, [token]);
  if (!token || !user) return <Login />;
  return isWorker(user) ? <WorkerApp key={user.id} /> : <CitizenApp key={user.id} />;
}
