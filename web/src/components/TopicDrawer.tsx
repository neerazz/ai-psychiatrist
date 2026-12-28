import type { TopicSnapshot } from "../types.js";

function TopicList({ title, values }: { title: string; values: string[] }) {
  return (
    <section>
      <h3>{title}</h3>
      {values.length ? (
        <ul>{values.map((value) => <li key={value}>{value}</li>)}</ul>
      ) : (
        <p className="topic-empty">None yet</p>
      )}
    </section>
  );
}

export function TopicDrawer({ topics }: { topics: TopicSnapshot }) {
  return (
    <aside className="topic-drawer" aria-label="Session topics">
      <div className="topic-heading">
        <span>Continuity</span>
        <strong>What we’re holding</strong>
      </div>
      <TopicList title="Active" values={topics.active} />
      <TopicList title="Still to explore" values={topics.pending} />
      {topics.emotionalArc ? (
        <section>
          <h3>Emotional arc</h3>
          <p>{topics.emotionalArc}</p>
        </section>
      ) : null}
    </aside>
  );
}