import type { ReactNode } from 'react';
import styles from './premium-auth.module.css';
import { AppearanceToggle } from '../components/AppearanceMode';

function CheckIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>;
}

export default function PremiumAuthLayout({
  children,
  compact = false,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <main className={`${styles.page} premium-auth-root${compact ? ` ${styles.compact}` : ''}`}>
      <section className={`${styles.story} premium-auth-story`} aria-label="LeadPilot CRM">
        <a className={styles.brand} href="/sign-in" aria-label="LeadPilot CRM & Sales Automation sign in">
          <img className={styles.logoImage} src="/brand-signin.png" alt="LeadPilot CRM & Sales Automation — Powered by MYR" />
        </a>

        <div className={styles.storyContent}>
          <span className={styles.eyebrow}>THE FUTURE OF CRM</span>
          <h1>Your business relationships, reimagined.</h1>
          <p>Manage your leads, build meaningful connections and move opportunities forward in one intelligent workspace.</p>
        </div>

        <div className={styles.visual} aria-hidden="true">
          <div className={styles.screenMock}>
            <div className={styles.screenTopbar}>
              <span className={styles.screenBrandMark}>L</span>
              <span className={styles.screenBrandName}>LeadPilot</span>
              <span className={styles.screenWorkspace}>Northstar workspace</span>
              <span className={styles.screenAvatar}>A</span>
            </div>
            <div className={styles.screenBody}>
              <nav className={styles.screenRail}>
                <i className={styles.railActive} /><i /><i /><i /><i />
                <span />
              </nav>
              <div className={styles.screenMain}>
                <div className={styles.screenHeading}>
                  <div><small>MONDAY, 28 NOVEMBER</small><strong>Your workspace at a glance</strong></div>
                  <span>＋ Add lead</span>
                </div>
                <div className={styles.screenMetrics}>
                  <div><small>Active leads</small><strong>128</strong><i>↑ 12%</i></div>
                  <div><small>Open deals</small><strong>24</strong><i>↑ 8%</i></div>
                  <div><small>Won this month</small><strong>₹4.8L</strong><i>↑ 18%</i></div>
                </div>
                <div className={styles.screenChart}>
                  <div><span>Pipeline momentum</span><small>Last 30 days&nbsp;⌄</small></div>
                  <svg viewBox="0 0 520 100" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id="screenChartFill" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor="#765de6" stopOpacity=".22" />
                        <stop offset="100%" stopColor="#765de6" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <path className={styles.chartGrid} d="M0 25H520M0 55H520M0 85H520" />
                    <path className={styles.chartArea} d="M0 82 C35 74 45 68 78 72 S125 48 164 57 S215 61 250 43 S300 55 340 38 S390 48 425 25 S485 34 520 10 L520 100 L0 100Z" />
                    <path className={styles.chartLine} d="M0 82 C35 74 45 68 78 72 S125 48 164 57 S215 61 250 43 S300 55 340 38 S390 48 425 25 S485 34 520 10" />
                    <circle className={styles.chartEnd} cx="520" cy="10" r="4" />
                  </svg>
                  <div className={styles.chartMonths}><span>Week 1</span><span>Week 2</span><span>Week 3</span><span>Week 4</span></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className={styles.benefits}>
          <span><i><svg viewBox="0 0 24 24"><path d="M4 18V9m5 9V5m5 13v-6m6 6V3" /></svg></i>Grow faster</span>
          <span><i><svg viewBox="0 0 24 24"><path d="M4 5h16v12H9l-5 4V5Z" /></svg></i>Work smarter</span>
          <span><i><CheckIcon /></i>Close more deals</span>
        </div>
      </section>

      <section className={styles.formSide} aria-label="Sign in to your workspace">
        <AppearanceToggle />
        <div className={styles.formCard}>
          {children}
          <aside className={styles.secure} aria-label="Security information">
            <span><svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" /></svg></span>
            <div><strong>SECURE &amp; PRIVATE</strong><small>Your workspace. Your data. Protected.</small></div>
          </aside>
        </div>
        <footer className={styles.formFooter}>© 2026 LeadPilot. All rights reserved.</footer>
      </section>
    </main>
  );
}
