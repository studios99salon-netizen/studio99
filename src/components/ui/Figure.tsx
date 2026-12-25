/** A large time, length or amount with its units small: 9:05 am, 8h 17m. */
export default function Figure({ children: text }: { children: string }) {
  return <>{text.split(/([a-z]+)/).map((part, i) => i % 2 ? <small key={i}>{part}</small> : part.trim())}</>;
}
