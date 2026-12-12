import React, { useState } from 'react';
import { RotateCw, ArrowUpRight } from 'lucide-react';
import ArchitectureMap from '../../landing/LandingPage/ArchitectureMap';
import { ServiceInspector } from '../../landing/LandingPage/ServiceInspector';
import type { View } from '../../landing/LandingPage/checkout';

export default function CheckoutDemo({ retry }: { retry: () => void }) {
  const [view, setView] = useState<View>('System');
  const [selected, setSelected] = useState(0);
  const props = {
    view,
    onChange: (level: View) => {
      setView(level);
      setSelected(0);
    },
    onSelect: setSelected,
  };
  return (
    <div className="code-architecture-viewer demo-viewer">
      <div className="demo-heading">
        <div>
          <h1>Checkout demo</h1>
          <p role="status">
            Your architecture map couldn’t load. This demo uses a checkout
            system.
          </p>
        </div>
        <button onClick={retry}>
          <RotateCw size={16} />
          Retry connection
        </button>
      </div>
      <div className="demo-panes">
        <ArchitectureMap {...props} />
        <div id="solution">
          <ServiceInspector {...props} selected={selected} />
        </div>
      </div>
      <a className="work-link" href="/#solution">
        View product tour <ArrowUpRight size={16} />
      </a>
    </div>
  );
}
