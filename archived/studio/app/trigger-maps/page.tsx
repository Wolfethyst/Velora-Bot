import { Link } from "react-router-dom";

export default function TriggerMapsPage(): React.ReactElement {
  return (
    <div className="page-shell">
      <section className="card section-scroll">
        <h2>Automation Moved</h2>
        <p>
          Trigger mapping is now in <Link to="/actions">Automation</Link>.
        </p>
      </section>
    </div>
  );
}
