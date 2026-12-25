import { createFileRoute } from '@tanstack/react-router'
import { BenchmarksBand } from '../components/BenchmarksBand'
import { BleedDiagram } from '../components/BleedDiagram'
import { CliBand } from '../components/CliBand'
import { ExtArrow, GarroteMark } from '../components/GarroteMark'
import { InkDefs } from '../components/InkDefs'
import { InstallSwitcher } from '../components/InstallSwitcher'
import {
  BENCHMARK_DATA,
  GUARDRAIL_ITEMS,
  SITE_META,
} from '../content/agent-doc'

export const Route = createFileRoute('/')({
  loader: () => ({
    meta: SITE_META,
    benchmarks: BENCHMARK_DATA,
  }),
  component: HomePage,
})

function HomePage() {
  const { meta, benchmarks } = Route.useLoaderData()

  return (
    <div className="garrote-root">
      <InkDefs />

      <div className="sheet">
        <header className="topbar">
          <nav className="topbar-nav" aria-label="Project links">
            <a href={meta.repoUrl} target="_blank" rel="noreferrer">
              github
              <ExtArrow />
            </a>
            <span className="topbar-sep" aria-hidden="true" />
            <a
              className="topbar-blood"
              href={meta.bloodUrl}
              target="_blank"
              rel="noreferrer"
            >
              written in blood
              <ExtArrow />
            </a>
            <span className="topbar-ver">v{meta.version}</span>
          </nav>
        </header>

        <main>
          <section className="hero" aria-label="Overview and installation">
            <div className="hero-inner">
              <h1 className="hero-lockup">
                <GarroteMark className="hero-emblem" />
                <span className="hero-wordmark">GARROTE</span>
                <span className="sr-only">
                  : a stupidly fast process and port killer, written in Blood
                </span>
              </h1>

              <p className="hero-lead">
                a{' '}
                <a className="ink-stamp" href="#bench">
                  stupidly fast
                </a>{' '}
                process and port killer. graceful{' '}
                <a className="ink-stamp" href="#bleed">
                  bleed escalation
                </a>
                , safe{' '}
                <a className="ink-stamp" href="#cli">
                  tree kill
                </a>
                ,{' '}
                <a className="ink-stamp" href="#guardrails">
                  zero footguns
                </a>{' '}
                on by default.{' '}
                <a
                  className="ink-stamp"
                  href={meta.bloodUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  written in blood
                </a>
                .
              </p>

              <p className="hero-status">
                <strong>early pre-alpha.</strong> built with blood v
                {meta.toolchain}. {meta.platforms}.
              </p>

              <InstallSwitcher meta={meta} />
            </div>
          </section>

          <BenchmarksBand benchmarks={benchmarks} meta={meta} />

          <CliBand />

          <section id="bleed" className="band" aria-labelledby="bleed-heading">
            <div className="band-rail">
              <h2 id="bleed-heading">how --bleed works</h2>
              <p>
                Escalates <code>SIGINT</code> → <code>SIGTERM</code> →{' '}
                <code>SIGKILL</code> with smart <code>SigIgn</code> skip on
                Linux, rescans children in <code>--tree</code>, and re-checks{' '}
                <code>start_token</code> before every <code>kill(2)</code>.
              </p>
            </div>
            <div className="band-body">
              <BleedDiagram />
            </div>
          </section>

          <section
            id="guardrails"
            className="band"
            aria-labelledby="guardrails-heading"
          >
            <div className="band-rail">
              <h2 id="guardrails-heading">zero footguns</h2>
              <p>
                Hard guardrails stay active even under <code>--force</code>.
                Built so neither you nor a coding agent kills the session it
                runs inside.
              </p>
            </div>
            <div className="band-body">
              <div className="guardrails-grid">
                {GUARDRAIL_ITEMS.map((item) => (
                  <article key={item.title} className="guardrail-cell">
                    <h3>{item.title}</h3>
                    <p>{item.description}</p>
                    <code className="guardrail-proof">{item.proof}</code>
                  </article>
                ))}
              </div>
            </div>
          </section>
        </main>

        <footer className="site-footer">
          <div className="footer-brand">
            <GarroteMark className="footer-mark" />
            <span>
              garrote v{meta.version} · MIT License
            </span>
          </div>

          <nav className="footer-links" aria-label="Footer links">
            <a href={meta.repoUrl} target="_blank" rel="noreferrer">
              GitHub
              <ExtArrow />
            </a>
            <a
              href={`${meta.repoUrl}/releases`}
              target="_blank"
              rel="noreferrer"
            >
              Releases
              <ExtArrow />
            </a>
            <a href="/llms.txt">llms.txt</a>
            <a href="/install.sh">install.sh</a>
            <a
              className="footer-blood"
              href={meta.bloodUrl}
              target="_blank"
              rel="noreferrer"
            >
              written in blood
              <ExtArrow />
            </a>
          </nav>
        </footer>
      </div>

      <div className="ink-grain" aria-hidden="true" />
      <div className="ink-paper" aria-hidden="true" />
    </div>
  )
}
