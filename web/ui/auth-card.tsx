import type { ReactNode } from "react";
import { Icon, type IconName } from "./icon";

export const AuthCard = ({ title, lede, icon, children }: { title: string; lede?: string; icon?: IconName; children: ReactNode }) => (
  <main id="main" className="wrap-form auth">
    <div className="panel auth-card">
      <header className="auth-head">
        {icon ? <div className="state-icon"><Icon name={icon} /></div> : <img src="/icons/favicon-96x96.png" width={56} height={56} alt="" />}
        <h1>{title}</h1>
        {lede && <p className="muted small">{lede}</p>}
      </header>
      {children}
    </div>
  </main>
);
