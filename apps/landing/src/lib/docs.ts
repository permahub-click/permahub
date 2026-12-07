import type { CollectionEntry } from 'astro:content';

export type DocEntry = CollectionEntry<'docs'>;
export const docSections = ['Getting started', 'Products', 'Guides', 'Reference'] as const;
export const docUrl = (id: string) => id === 'overview' ? '/docs/' : `/docs/${id}/`;
export const sortDocs = (entries: DocEntry[]) => entries.sort((a, b) => a.data.order - b.data.order);
export const docLabel = (entry: DocEntry) => entry.id === 'overview' ? 'Introduction' : entry.data.title;

export function plainText(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`#*>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
