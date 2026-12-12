import React, { useEffect, useState } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import {
  ArrowUpRight,
  Boxes,
  FolderGit2,
  ListChecks,
  Settings as Cog,
} from 'lucide-react';
import KFLogo from './@components/KFLogo';
import CodeArchitectureViewer from './@components/architecture-map/CodeArchitectureViewer/CodeArchitectureViewer';
import Notification from './@components/notification/Notification';
import FileUploader from './@components/upload-extract/FileUploader/FileUploader';
import RepoExplorer from './@components/upload-extract/RepoExplorer/RepoExplorer';
import {
  RepoProvider,
  useRepos,
} from './@components/upload-extract/RepoProvider/RepoProvider';
import Settings from './@components/settings/Settings/Settings';
import { ReviewDashboard } from './pages/ReviewDashboard';
import './App.scss';

const pages = [
  { path: '/workspace', label: 'Workspace', icon: FolderGit2 },
  { path: '/code-architecture', label: 'Architecture', icon: Boxes },
  { path: '/review', label: 'Review', icon: ListChecks },
  { path: '/settings', label: 'Settings', icon: Cog },
];

function Workspace() {
  const { repos } = useRepos();
  const [notice, setNotice] = useState<{
    message: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  return (
    <div className="work-body">
      {notice && <Notification {...notice} onClose={() => setNotice(null)} />}
      <div className="work-title">
        <div>
          <h1>Workspace</h1>
          <p>Add a repository to map its services and dependencies.</p>
        </div>
        <a className="work-link" href="/#solution">
          View demo <ArrowUpRight size={16} />
        </a>
      </div>
      <div className="source-grid">
        <section className="work-card">
          <h2>Add a source</h2>
          <FileUploader
            showNotification={(message, type) => setNotice({ message, type })}
          />
        </section>
        <section className="work-card">
          <h2>
            Repository queue <span className="repo-count">{repos.length}</span>
          </h2>
          <RepoExplorer />
          {repos.some((repo) => repo.status === 'completed') && (
            <Link className="work-link" to="/code-architecture">
              Open architecture map <ArrowUpRight size={16} />
            </Link>
          )}
        </section>
      </div>
      <div className="work-assist">
        <p>Want a free map of your first repository?</p>
        <a
          className="work-link"
          href="mailto:vlad@knowledge-forge.com?subject=Map%20my%20codebase"
        >
          Request a 20-minute walkthrough <ArrowUpRight size={16} />
        </a>
      </div>
    </div>
  );
}

export default function WorkspaceApp() {
  const { pathname } = useLocation();
  const page = pages.find((p) => pathname.startsWith(p.path));
  useEffect(() => {
    document.title = (page?.label ?? 'Workspace') + ' · KnowledgeForge';
  }, [page]);
  return (
    <RepoProvider>
      <div className="work-app">
        <header className="work-header">
          <a href="/" aria-label="KnowledgeForge home">
            <KFLogo />
          </a>
          <nav aria-label="Application">
            {pages.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={path}>
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
          </nav>
          <a
            className="work-github"
            href="https://github.com/vladbrincoveanu/KnowledgeForge"
            target="_blank"
            rel="noopener noreferrer"
          >
            <img src="/assets/icons/github.svg" width="19" height="19" alt="" />{' '}
            GitHub <ArrowUpRight size={14} />
          </a>
        </header>
        <main
          className={
            pathname === '/code-architecture' ? 'work-graph' : 'work-main'
          }
          key={pathname}
        >
          <Routes>
            <Route path="workspace" element={<Workspace />} />
            <Route
              path="code-architecture"
              element={<CodeArchitectureViewer />}
            />
            <Route
              path="review/*"
              element={
                <div className="work-body">
                  <div className="work-title">
                    <div>
                      <h1>Review queue</h1>
                      <p>
                        Check extracted fields against the supporting evidence.
                      </p>
                    </div>
                  </div>
                  <ReviewDashboard />
                </div>
              }
            />
            <Route
              path="settings"
              element={
                <div className="work-body work-settings">
                  <div className="work-title">
                    <div>
                      <h1>Settings</h1>
                      <p>
                        Manage your API connection and extraction preferences
                        for this session.
                      </p>
                    </div>
                  </div>
                  <Settings />
                </div>
              }
            />
            <Route path="*" element={<Navigate to="/workspace" replace />} />
          </Routes>
        </main>
      </div>
    </RepoProvider>
  );
}
