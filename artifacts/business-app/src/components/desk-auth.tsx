import type { ReactNode } from "react";
import { DeskMark } from "./connected-desk";
import "./desk-auth.css";

function HomeLink() {
  return <a href="/" className="desk-logo"><DeskMark />TradeWorkDesk</a>;
}

export function DeskAuth({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="desk desk-register desk-auth">
      <div className="desk-register-inner">
        <aside>
          <HomeLink />
          <img src="/desk/engineer.webp" alt="" width="1536" height="1024" loading="lazy" />
        </aside>
        <div className="desk-form">
          <HomeLink />
          <h1>{title}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}
