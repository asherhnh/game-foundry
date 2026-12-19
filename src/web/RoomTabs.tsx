import type { KeyboardEvent } from "react";

export type RoomTabItem<T extends string> = {
  id: T;
  label: string;
  status?: string;
  tone?: "neutral" | "attention" | "done" | "blocked";
};

type Props<T extends string> = {
  label: string;
  tabs: RoomTabItem<T>[];
  active: T;
  onChange: (id: T) => void;
};

export function RoomTabs<T extends string>({ label, tabs, active, onChange }: Props<T>) {
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowLeft"
            ? (index - 1 + tabs.length) % tabs.length
            : (index + 1) % tabs.length;
    const next = tabs[nextIndex];
    onChange(next.id);
    const tabList = event.currentTarget.closest('[role="tablist"]');
    tabList?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  return (
    <div className="room-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          tabIndex={active === tab.id ? 0 : -1}
          className={`room-tab ${active === tab.id ? "active" : ""}`}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => handleKeyDown(event, index)}
        >
          <span>{tab.label}</span>
          {tab.status && <em className={`tab-status ${tab.tone ?? "neutral"}`}>{tab.status}</em>}
        </button>
      ))}
    </div>
  );
}

