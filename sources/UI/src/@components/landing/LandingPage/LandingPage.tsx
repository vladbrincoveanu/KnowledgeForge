import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleDot,
  Code2,
  FileCode,
  Folder,
  GitBranch,
  Layers,
  Menu,
  Play,
} from 'lucide-react';
import KFLogo from '../../KFLogo';
import ArchitectureMap from './ArchitectureMap';
import { ServiceInspector } from './ServiceInspector';
import type { View } from './checkout';

const source = 'https://github.com/vladbrincoveanu/KnowledgeForge';
const walkthrough =
  'mailto:vlad@knowledge-forge.com?subject=Map%20my%20codebase';
const nav = [
  ['solution', 'Product'],
  ['how-it-works', 'How it works'],
  ['security', 'Security'],
  ['about', 'About'],
];
const languages = ['Python', 'TypeScript', 'Java', 'Go', 'JavaScript', 'Ruby'];
const securityDetails = [
  [
    'Private repositories',
    'Connect with an access token or upload a project folder.',
  ],
  ['Hosting options', 'Host the map in the EU, in your cloud or on premises.'],
  ['Security controls', 'We design for ISO 27001 and SOC 2 controls.'],
  [
    'Sensitive data',
    'Follow the links from each service to the databases and vendors it uses.',
  ],
  [
    'Coding agents',
    'Agents can use the dependencies and owners for the service in question.',
  ],
];

function Start({ wide = false }: { wide?: boolean }) {
  return (
    <a
      className={'btn btn--primary' + (wide ? ' btn--xl btn--wide' : '')}
      href="/workspace"
    >
      Map my codebase <ArrowRight size={18} aria-hidden />
    </a>
  );
}

function Navigation() {
  const [active, setActive] = useState('');
  useEffect(() => {
    if (!window.IntersectionObserver) return;
    const sections = ['top', ...nav.map(([target]) => target)];
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(entry.target.id);
        }
      },
      { rootMargin: '-72px 0px -45% 0px' },
    );
    for (const id of sections) {
      const section =
        id === 'top'
          ? document.querySelector('.hero')
          : document.getElementById(id);
      if (section) observer.observe(section);
    }
    return () => observer.disconnect();
  }, []);
  return (
    <header className="nav nav--centre">
      <div className="wrap nav__bar">
        <a className="skip-link" href="#top">
          Skip to content
        </a>
        <a className="nav__logo" href="#top">
          <KFLogo />
        </a>
        <nav className="nav__links" aria-label="Main">
          {nav.map(([target, label]) => (
            <div className="nav__item" key={target}>
              <a
                className="nav__link"
                aria-current={active === target ? 'location' : undefined}
                href={'#' + target}
              >
                {label}
              </a>
            </div>
          ))}
        </nav>
        <div className="nav__actions">
          <a
            className="nav__link gh"
            href={source}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="KnowledgeForge on GitHub"
          >
            <img
              loading="lazy"
              src="/assets/icons/github.svg"
              width="21"
              height="21"
              alt=""
            />
            GitHub
            <ArrowUpRight size={14} aria-hidden />
          </a>
          <Start />
        </div>
        <button
          className="nav__toggle"
          aria-expanded="false"
          aria-label="Menu"
          type="button"
        >
          <Menu size={19} />
        </button>
      </div>
    </header>
  );
}

function HowItWorks() {
  return (
    <section className="section ground-inverse" id="how-it-works">
      <div className="wrap">
        <div className="section-head">
          <h2>From repository to map in 3 steps</h2>
          <p>
            Follow a checkout request across the services that handle a payment.
          </p>
        </div>
        <div className="grid workflow">
          <article className="card card--row span-4 m-nolift">
            <div className="step-copy">
              <span className="step-num">01</span>
              <h3>Choose a repository</h3>
              <p>
                Add a Git URL or upload the project folder from your computer.
              </p>
            </div>
            <div
              className="ui code-fragment"
              data-ui=""
              role="group"
              aria-label="Repository browser"
            >
              <div>
                <img
                  src="/assets/icons/github.svg"
                  alt="GitHub"
                  loading="lazy"
                  width="20"
                  height="20"
                />
                storefront
              </div>
              <div>
                <GitBranch />
                main
              </div>
              <div>
                <Folder />
                payments
              </div>
              <div>
                <FileCode />
                charge.ts
              </div>
            </div>
          </article>
          <article className="card card--row span-4 m-nolift">
            <div className="step-copy">
              <span className="step-num">02</span>
              <h3>Trace a dependency</h3>
              <p>
                KnowledgeForge reads the source to find calls between services
                and identify their owners.
              </p>
            </div>
            <div
              className="ui code-fragment"
              data-ui=""
              role="group"
              aria-label="Service dependency tree"
            >
              <div>
                <Layers />
                Checkout
              </div>
              <div>
                <Code2 />
                Payments API
              </div>
              <div>
                <ChevronRight />
                Gateway
              </div>
              <div>
                <ChevronRight />
                Ledger
              </div>
            </div>
          </article>
          <article className="card card--row span-4 m-nolift">
            <div className="step-copy">
              <span className="step-num">03</span>
              <h3>Ask about a change</h3>
              <p>
                Query the map in plain language or pass the relevant code to an
                AI agent.
              </p>
            </div>
            <div
              className="ui code-fragment"
              data-ui=""
              role="group"
              aria-label="Example question about receipts"
            >
              <div>
                <CircleDot />
                Payments API
              </div>
              <p>What triggers a receipt?</p>
              <p>
                The notifications worker picks up the payment confirmation from
                the queue.
              </p>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

function Security() {
  return (
    <section className="section" id="security">
      <div className="wrap grid grid--top">
        <div className="span-5">
          <h2>Security and deployment</h2>
          <a
            className="link contact-link"
            href="mailto:iulia@knowledge-forge.com?subject=Security"
          >
            Ask about security
          </a>
          <div className="offer" data-moment="counter-rolls">
            <div>
              <span className="t-stat">1</span> free repository map
            </div>
            <div>
              <span className="t-stat">20</span> minutes per call
            </div>
          </div>
          <a className="link" href={walkthrough}>
            Request a walkthrough
          </a>
        </div>
        <dl className="faq span-6 start-7">
          {securityDetails.map(([topic, details]) => (
            <div key={topic} className="faq__item">
              <dt>{topic}</dt>
              <dd>{details}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="footer closing footer--statement" id="about">
      <div className="wrap">
        <div className="closing__cta close--type" id="cta">
          <h2>Map your first repository</h2>
          <p>
            Start in the workspace or ask the founders to walk you through your
            map.
          </p>
          <Start wide />
        </div>
        <div className="closing__links">
          <div className="grid">
            <div className="span-5">
              <a className="nav__logo" href="#top">
                <KFLogo />
              </a>
              <p className="footer__lede">
                Iulia and Vlad built KnowledgeForge to trace dependencies in
                their own code.
              </p>
            </div>
            <div className="span-2 start-7 footer__col">
              <h3>Product</h3>
              <ul>
                <li>
                  <a href="#solution">Interactive map</a>
                </li>
                <li>
                  <a href="/code-architecture">Architecture viewer</a>
                </li>
                <li>
                  <a href={source}>GitHub</a>
                </li>
              </ul>
            </div>
            <div className="span-2 footer__col">
              <h3>Founders</h3>
              <ul>
                <li>
                  <a href="https://www.linkedin.com/in/iulia-rinea-4820a520a/">
                    Iulia Rinea ↗
                  </a>
                </li>
                <li>
                  <a href="https://www.linkedin.com/in/vlad-brincoveanu-97862b12b/">
                    Vlad Brincoveanu ↗
                  </a>
                </li>
              </ul>
            </div>
            <div className="span-2 footer__col">
              <h3>Contact</h3>
              <ul>
                <li>
                  <a href={walkthrough}>Book a walkthrough</a>
                </li>
                <li>
                  <a href="mailto:iulia@knowledge-forge.com">Email Iulia</a>
                </li>
                <li>
                  <a href="mailto:vlad@knowledge-forge.com">Email Vlad</a>
                </li>
              </ul>
            </div>
          </div>
          <div className="footer__legal">
            <span>© {new Date().getFullYear()} KnowledgeForge</span>
            <span>Product names and logos are trademarks of their owners.</span>
          </div>
        </div>
      </div>
    </footer>
  );
}

export default function LandingPage() {
  const [view, setView] = useState<View>('System');
  const [selected, setSelected] = useState(0);
  function changeLevel(level: View) {
    setView(level);
    setSelected(0);
  }
  useEffect(() => {
    // The kit reads the mounted page once and owns its entrance, menu and reduced-motion behavior.
    if (!window.matchMedia) return;
    for (const file of ['system', 'motion/motion', 'layout/layout']) {
      const url = '/assets/' + file + '.js';
      void import(/* @vite-ignore */ url);
    }
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView();
  }, []);
  const map = { view, onChange: changeLevel, onSelect: setSelected };
  return (
    <>
      <Navigation />
      <main id="top">
        <section
          className="hero hero--split"
          data-enter=""
          aria-labelledby="hero-h"
        >
          <div className="wrap">
            <div className="hero-text grid hero__grid">
              <div className="hero__text span-5">
                <div className="hero__kicker">
                  <span>
                    <GitBranch size={16} aria-hidden />
                    Interactive C4 maps
                  </span>
                </div>
                <h1 id="hero-h">
                  Your software
                  <br /> architecture,
                  <br /> <span>mapped.</span>
                </h1>
                <p className="hero__lead">
                  KnowledgeForge turns your code into a live architecture map.
                  Trace dependencies, find service owners and see what a change
                  will affect.
                </p>
                <div className="btn-row">
                  <Start />
                  <a className="btn btn--secondary" href="#solution">
                    <Play size={16} aria-hidden />
                    View demo
                  </a>
                </div>
                <p className="hero-note">
                  <Check size={16} aria-hidden />
                  Free for 1 repository
                </p>
              </div>
              <ArchitectureMap {...map} />
            </div>
            <div className="tech-stack">
              <span>Supported languages</span>
              {languages.map((lang) => (
                <div key={lang}>
                  <img
                    loading="lazy"
                    src={'/assets/icons/' + lang.toLowerCase() + '.svg'}
                    alt={lang === 'Go' ? lang : ''}
                    width={lang === 'Go' ? 56 : 26}
                    height="26"
                  />
                  {lang !== 'Go' && lang}
                </div>
              ))}
            </div>
          </div>
        </section>
        <section className="section" id="solution">
          <div className="wrap">
            <div className="grid grid--top">
              <h2 className="span-5">Inside a checkout system</h2>
              <p className="span-6 start-7 t-lead">
                Pick a service to see what it calls and what calls it. Switch
                views to follow a payment down to the code.
              </p>
            </div>
            <div
              className="frame product-window fill"
              data-visual=""
              data-fx="fluted-glass"
              data-fx-palette='{"bg":"#dce8f9","surface":"#adc7ee","ink":"#172f55","accent":"#3767d6"}'
            >
              <ServiceInspector {...map} selected={selected} />
            </div>
          </div>
        </section>
        <HowItWorks />
        <Security />
      </main>
      <Footer />
    </>
  );
}
