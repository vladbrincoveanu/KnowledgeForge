import React, { lazy, Suspense } from 'react';
import { hosted } from './workspace/map';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './@components/landing/LandingPage/LandingPage.scss';
import LandingPage from './@components/landing/LandingPage/LandingPage';

const WorkspaceApp = lazy(() => import('./WorkspaceApp'));

export default function App() {
  return (
    <BrowserRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route
          path="/"
          element={
            hosted ? <Navigate to="/workspace" replace /> : <LandingPage />
          }
        />
        <Route
          path="/index.html"
          element={
            hosted ? <Navigate to="/workspace" replace /> : <LandingPage />
          }
        />
        <Route
          path="*"
          element={
            <Suspense fallback={<div role="status">Opening workspace…</div>}>
              <WorkspaceApp />
            </Suspense>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
