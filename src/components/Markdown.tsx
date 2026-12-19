// ponytail: the little markdown a treasurer writes in the guide (#/##/### headings, - and 1. lists,
// **bold**, paragraphs). No HTML, links or tables; swap in a markdown library if guides need them.
import type { ReactNode } from 'react'

const inline = (s: string): ReactNode[] =>
  s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part))

export default function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let para: string[] = []
  const flush = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join(' '))}</p>)
    para = []
    if (list) {
      const items = list.items.map((x, i) => <li key={i}>{inline(x)}</li>)
      out.push(list.ordered ? <ol key={out.length} className="list-decimal pl-5">{items}</ol> : <ul key={out.length} className="list-disc pl-5">{items}</ul>)
    }
    list = null
  }
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    const li = /^(-|\d+\.)\s+(.*)$/.exec(line)
    if (!line) flush()
    else if (h) {
      flush()
      const n = h[1]!.length
      out.push(n === 1
        ? <h1 key={out.length} className="font-serif text-3xl tracking-tight text-balance">{h[2]}</h1>
        : n === 2 ? <h2 key={out.length} className="pt-2 font-serif text-2xl">{h[2]}</h2>
        : <h3 key={out.length} className="font-serif text-xl">{h[2]}</h3>)
    } else if (li) {
      const ordered = li[1] !== '-'
      if (para.length || (list && list.ordered !== ordered)) flush()
      list ??= { ordered, items: [] }
      list.items.push(li[2]!)
    } else {
      if (list) flush()
      para.push(line)
    }
  }
  flush()
  return <div className="flex flex-col gap-3 leading-relaxed [&_li]:mb-1.5">{out}</div>
}
