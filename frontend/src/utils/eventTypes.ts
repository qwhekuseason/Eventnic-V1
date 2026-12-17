/** Shared list of event types used by the create/edit wizard and the Explore filters. */
export interface EventTypeOption {
  label: string;
  icon: string; // Material Symbols name
}

export const EVENT_TYPES: EventTypeOption[] = [
  { label: 'Conference', icon: 'co_present' },
  { label: 'Workshop', icon: 'draw' },
  { label: 'Seminar', icon: 'school' },
  { label: 'Concert', icon: 'music_note' },
  { label: 'Party', icon: 'celebration' },
  { label: 'Festival', icon: 'festival' },
  { label: 'Dinner', icon: 'restaurant' },
  { label: 'Wedding', icon: 'favorite' },
  { label: 'Awards Night', icon: 'emoji_events' },
  { label: 'Pageant', icon: 'workspace_premium' },
  { label: 'Birthday', icon: 'cake' },
  { label: 'Graduation', icon: 'school' },
  { label: 'Networking', icon: 'groups' },
  { label: 'Exhibition', icon: 'storefront' },
  { label: 'Sports', icon: 'sports_soccer' },
  { label: 'Religious', icon: 'church' },
  { label: 'Fundraiser', icon: 'volunteer_activism' },
  { label: 'Comedy Show', icon: 'theater_comedy' },
  { label: 'Product Launch', icon: 'rocket_launch' },
  { label: 'Funeral', icon: 'local_florist' },
];

const ICON_LOOKUP: Record<string, string> = EVENT_TYPES.reduce(
  (acc, t) => ({ ...acc, [t.label.toLowerCase()]: t.icon }),
  { all: 'apps' } as Record<string, string>,
);

export const eventTypeIcon = (label?: string) => ICON_LOOKUP[(label || '').toLowerCase()] || 'category';

/** Colour block for an event type, so the same kind of event always wears the same colour. */
const BLOCK_BY_TYPE: Record<string, string> = {
  Concert: 'block-violet', Party: 'block-pink', Festival: 'block-pink', 'Comedy Show': 'block-pink',
  'Awards Night': 'block-sun', Pageant: 'block-sun', Graduation: 'block-sun', Birthday: 'block-sun',
  Conference: 'block-teal', Workshop: 'block-teal', Seminar: 'block-teal', Networking: 'block-teal', Exhibition: 'block-teal', 'Product Launch': 'block-teal',
  Wedding: 'block-coral', Dinner: 'block-coral', Fundraiser: 'block-coral', Sports: 'block-coral',
};
export const eventTypeBlock = (category?: string) => (category && BLOCK_BY_TYPE[category]) || 'block-violet';
