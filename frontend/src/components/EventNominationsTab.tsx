import NominationsManagerApi from './NominationsManagerApi';

export default function EventNominationsTab({ eventId }: { eventId: string }) {
  return <NominationsManagerApi key={eventId} eventId={eventId} />;
}
