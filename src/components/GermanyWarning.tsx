import { useState } from "react";
import "./GermanyWarning.css";

interface GermanyWarningProps {
  onAccept: () => void;
}

export default function GermanyWarning({ onAccept }: GermanyWarningProps) {
  const [accepted, setAccepted] = useState(false);

  return (
    <div className="germany-warning-overlay">
      <div className="germany-warning-modal">
        <div className="germany-warning-icon">
          <svg viewBox="0 0 24 24" width="48" height="48" fill="currentColor">
            <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
          </svg>
        </div>
        <h2>Rechtlicher Hinweis</h2>
        <p className="germany-warning-text">
          Direktes Torrent-Streaming ist in Deutschland illegal. Diese Version
          nutzt ausschlie&szlig;lich Debrid &ndash; Ihre IP wird niemals mit einem
          Torrent-Schwarm verbunden.
        </p>
        <p className="germany-warning-subtext">
          Direct torrent streaming is illegal in Germany. This version uses debrid
          services exclusively &ndash; your IP address is never connected to a
          torrent swarm.
        </p>
        <label className="germany-warning-checkbox">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          <span>Ich habe verstanden / I understand</span>
        </label>
        <button
          className="germany-warning-btn"
          disabled={!accepted}
          onClick={onAccept}
        >
          Weiter / Continue
        </button>
      </div>
    </div>
  );
}
