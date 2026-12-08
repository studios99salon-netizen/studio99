export function broadcastReceipts(
  message: { sender_id: number; created_at: number; read_by?: number[] },
  activePeople: readonly { _id: number; created_at: number }[],
) {
  const readers = new Set(message.read_by);
  let recipients = 0;
  let readBy = 0;
  for (const person of activePeople) {
    if (person._id === message.sender_id || person.created_at > message.created_at) continue;
    recipients++;
    if (readers.has(person._id)) readBy++;
  }
  return { recipients, readBy };
}
