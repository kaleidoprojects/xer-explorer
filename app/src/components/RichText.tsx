import { Fragment, type ReactNode } from 'react';
import { useStore } from '../store';

/**
 * Kal's answers: short paragraphs and "- " lists, **bold**, and item ids in square brackets, which
 * become links that pick the item out on the graph and open its details.
 */
export function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length)
      blocks.push(
        <ul key={`l${blocks.length}`}>
          {list.map((item, i) => (
            <li key={i}>
              <Inline text={item} />
            </li>
          ))}
        </ul>,
      );
    list = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (/^[-*•]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      list.push(line.replace(/^([-*•]|\d+[.)])\s+/, ''));
      continue;
    }
    flush();
    if (line) blocks.push(<p key={`p${blocks.length}`}><Inline text={line.replace(/^#+\s*/, '')} /></p>);
  }
  flush();
  return <>{blocks}</>;
}

function Inline({ text }: { text: string }) {
  const known = useStore((s) => s.knownIds);
  const select = useStore((s) => s.select);
  const setHighlight = useStore((s) => s.setHighlight);
  const parts = text.split(/(\*\*[^*]+\*\*|\[[A-Za-z0-9:_ .&()'/-]{2,60}\])/g);
  return (
    <>
      {parts.map((part, i) => {
        if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
        const m = /^\[(.+)\]$/.exec(part);
        if (m) {
          const ids = m[1].split(/\s*[,;]\s*/);
          if (ids.every((id) => known.has(id)))
            return (
              <Fragment key={i}>
                {ids.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="id-chip"
                    title="Show this on the graph"
                    onClick={() => {
                      setHighlight([id]);
                      select(id);
                    }}
                  >
                    {id}
                  </button>
                ))}
              </Fragment>
            );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
