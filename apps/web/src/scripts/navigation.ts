// UI routes only. Workspace authorization and v2 domain DTOs belong to shared contracts.
export const destinations = {
  overview: { label: 'Overview', description: 'Your signed workspace, projects and all four Free product workflows.' },
  buckets: {
    label: 'Bucket',
    description: 'Manage Bucket metadata, repository records and generation references, or explore legacy public Git.',
  },
  sites: {
    label: 'Static Sites',
    description:
      'Manage Site metadata and release intents, with legacy static history and compatible bindings preserved.',
  },
  fullstack: {
    label: 'Fullstack',
    description: 'Source builds and digest-pinned images belong to an explicitly authorized Sandbox Preview.',
  },
  appforge: {
    label: 'AppForge',
    description: 'Manage application metadata, typed artifact references and immutable versioned releases.',
  },
  usage: { label: 'Usage', description: 'Storage, compute and provider funding are separate measurements.' },
  activity: {
    label: 'Activity',
    description: 'Durable product activity must come from an authorized operation history.',
  },
  create: {
    label: 'Create project',
    description: 'Start with a task. Create project and resource metadata in your authorized workspace.',
  },
  publish: {
    label: 'Publish release',
    description: 'Choose verified content, review your Site and sign a channel change.',
  },
  settings: { label: 'Settings', description: 'Control this browser’s appearance and memory-only signing identity.' },
} as const;
export type Destination = keyof typeof destinations;
export function destinationFromPath(path: string): Destination {
  const name = path.replace(/^\/+|\/+$/g, '');
  if (name === 'login') return 'overview';
  return Object.hasOwn(destinations, name) ? (name as Destination) : 'buckets';
}
