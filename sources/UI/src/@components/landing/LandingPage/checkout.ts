import {
  AppWindow,
  BadgeCheck,
  Bell,
  Boxes,
  Braces,
  Code2,
  CreditCard,
  Database,
  FileCode,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Mail,
  MessageSquare,
  Network,
  Server,
  ShoppingBag,
  User,
  Webhook,
} from 'lucide-react';

export type View = 'Business' | 'System' | 'Code';
export const levels = { Business: Globe, System: Layers, Code: Code2 };

export type Service = {
  label: string;
  type: string;
  icon: typeof Code2;
  description: string;
  links: number[];
};

// The three views follow the same payment from the shop to the ledger.
export const checkout: Record<View, Service[]> = {
  Business: [
    {
      label: 'Checkout',
      type: 'Product',
      icon: ShoppingBag,
      description:
        'Takes payment for a basket and sends a receipt after the bank confirms the charge.',
      links: [2, 3, 4],
    },
    {
      label: 'Customer',
      type: 'Person',
      icon: User,
      description:
        'Checks out through the storefront and receives an email when payment succeeds.',
      links: [0],
    },
    {
      label: 'Identity',
      type: 'Identity provider',
      icon: Lock,
      description: 'Confirms who is placing the order before checkout starts.',
      links: [],
    },
    {
      label: 'Bank',
      type: 'External system',
      icon: CreditCard,
      description:
        'Approves or declines a charge and reports its final status.',
      links: [0],
    },
    {
      label: 'Email',
      type: 'External system',
      icon: Mail,
      description:
        'Delivers receipts to the email address associated with the order.',
      links: [1],
    },
    {
      label: 'Finance',
      type: 'Team',
      icon: BadgeCheck,
      description:
        'Checks the recorded charges against the bank’s settlement records.',
      links: [3, 0],
    },
    {
      label: 'Support',
      type: 'Team',
      icon: MessageSquare,
      description: 'Looks up a payment when a customer asks about a charge.',
      links: [0],
    },
  ],
  System: [
    {
      label: 'Payments API',
      type: 'Service',
      icon: Boxes,
      description:
        'Validates the checkout request, submits the charge and records the result in the ledger.',
      links: [2, 3, 4, 5],
    },
    {
      label: 'Web app',
      type: 'Frontend',
      icon: AppWindow,
      description:
        'Collects the order and starts a payment through the checkout endpoint.',
      links: [0, 2],
    },
    {
      label: 'Auth service',
      type: 'Service',
      icon: Lock,
      description:
        'Verifies session tokens for the storefront and the payments endpoint.',
      links: [],
    },
    {
      label: 'Gateway',
      type: 'External API',
      icon: CreditCard,
      description:
        'Processes the charge and sends a webhook when the payment status changes.',
      links: [0],
    },
    {
      label: 'Event queue',
      type: 'Message broker',
      icon: Layers,
      description:
        'Carries confirmed payment events to the worker that prepares receipts.',
      links: [6],
    },
    {
      label: 'Database',
      type: 'PostgreSQL',
      icon: Database,
      description:
        'Stores the order ID, the amount charged and the latest settlement status.',
      links: [],
    },
    {
      label: 'Notifications',
      type: 'Worker',
      icon: Bell,
      description:
        'Consumes payment events and sends a receipt for each completed order.',
      links: [],
    },
  ],
  Code: [
    {
      label: 'ChargeService',
      type: 'Class',
      icon: Braces,
      description:
        'Coordinates payment authorization, writes the ledger entry and publishes the resulting event.',
      links: [2, 3, 4, 5],
    },
    {
      label: 'Controller',
      type: 'HTTP handler',
      icon: FileCode,
      description:
        'Parses the checkout request and passes a validated order to ChargeService.',
      links: [0],
    },
    {
      label: 'TokenCheck',
      type: 'Function',
      icon: KeyRound,
      description: 'Verifies the caller’s token before a charge can proceed.',
      links: [],
    },
    {
      label: 'StripeClient',
      type: 'API client',
      icon: Server,
      description:
        'Sends a payment intent to the processor and returns its identifier.',
      links: [],
    },
    {
      label: 'Publisher',
      type: 'Class',
      icon: Network,
      description: 'Publishes the confirmed order ID for downstream consumers.',
      links: [],
    },
    {
      label: 'Ledger',
      type: 'Repository',
      icon: Database,
      description: 'Persists a single transaction for each payment identifier.',
      links: [],
    },
    {
      label: 'Webhook',
      type: 'HTTP handler',
      icon: Webhook,
      description:
        'Receives charge status changes and updates the ledger before publishing a confirmation.',
      links: [5, 4],
    },
  ],
};
