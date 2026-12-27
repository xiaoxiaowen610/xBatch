import { Box, Braces, Gift } from 'lucide-react';
import { XLogo } from './XLogo';
import type { DiscoverCandidate } from '../lib/discover';

export function DiscoverArt({ id, kind }: { id: string; kind: DiscoverCandidate['artKind'] }) {
  if (kind === 'claude_batch') {
    return (
      <svg className="discover-art" aria-hidden="true" preserveAspectRatio="xMidYMid slice" viewBox="0 0 190 120">
        <defs>
          <linearGradient id={`g-${id}`} x2="0.8" y2="1">
            <stop stopColor="#fff2dc" />
            <stop offset="1" stopColor="#ffbb95" />
          </linearGradient>
        </defs>
        <rect width="190" height="120" fill={`url(#g-${id})`} />
        <path d="M8 41H54V12M130 111V92H182V65" fill="none" stroke="#e89b70" strokeWidth="1.5" strokeDasharray="4 4" />
        <g fill="#fff6ec">
          <rect x="23" y="20" width="86" height="64" rx="8" />
          <rect x="47" y="31" width="115" height="72" rx="8" stroke="#ecab83" />
          <path stroke="#efc7a9" d="M47 47H162" />
        </g>
        <path strokeLinecap="round" stroke="#ec8049" strokeWidth="4" strokeDasharray=".2 7" d="M56 39H75" />
        <path fill="#e46d36" d="M76 57H133V65H142V83H132V91H126V84H120V91H114V84H94V91H88V84H82V91H76V83H67V65H76Z" />
        <path stroke="#39261f" strokeWidth="5" d="M88 64V75M120 64V75" />
        <path stroke="#da7447" strokeWidth="3" fill="none" d="M31 89L20 98L31 107M162 12L173 21L162 30" />
        <path fill="white" d="M152 14l3 8 8 3-8 3-3 8-3-8-8-3 8-3zM36 70l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
      </svg>
    );
  }

  if (kind === 'codex_cli') {
    return (
      <svg className="discover-art" aria-hidden="true" preserveAspectRatio="xMidYMid slice" viewBox="0 0 190 120">
        <defs>
          <linearGradient id={`g-${id}`} x2="0.8" y2="1">
            <stop stopColor="#e1f3ff" />
            <stop offset="1" stopColor="#88b4ff" />
          </linearGradient>
          <linearGradient id={`term-${id}`} x2=".7" y2="1">
            <stop stopColor="#618efa" />
            <stop offset="1" stopColor="#1549dc" />
          </linearGradient>
        </defs>
        <rect width="190" height="120" fill={`url(#g-${id})`} />
        <path fill="#87aeff" d="M8 105L99 54L187 91L117 120H33Z" />
        <path fill="#f7fbff" d="M29 70C-2 67 8 44 23 43Q33 15 57 35Q80 26 84 49L76 70Z" />
        <g transform="translate(48 23) rotate(-7 49 36)">
          <rect width="104" height="79" y="6" rx="14" fill="#1d50cd" />
          <rect width="104" height="76" rx="14" fill={`url(#term-${id})`} stroke="#fff" strokeWidth="2" />
          <path stroke="white" strokeLinecap="round" strokeLinejoin="round" strokeWidth="7" fill="none" d="M28 25L44 39L28 54M56 53H74" />
        </g>
        <path fill="#eef8ff" d="M129 108C111 99 120 83 132 83Q143 60 161 80Q186 78 182 101L170 108Z" />
        <path fill="white" d="M152 14l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
      </svg>
    );
  }

  if (kind === 'video_consistency') {
    return (
      <svg className="discover-art" aria-hidden="true" preserveAspectRatio="xMidYMid slice" viewBox="0 0 190 120">
        <defs>
          <linearGradient id={`g-${id}`} x2="0.8" y2="1">
            <stop stopColor="#f5edff" />
            <stop offset="1" stopColor="#c0acff" />
          </linearGradient>
        </defs>
        <rect width="190" height="120" fill={`url(#g-${id})`} />
        <path d="M-6 86Q58 152 124 72Q173 13 202 42" stroke="#8b69e5" fill="none" strokeWidth="23" />
        <path d="M-6 86Q58 152 124 72Q173 13 202 42" stroke="#e3dcff" fill="none" strokeDasharray="12 4" strokeWidth="14" />
        <g transform="rotate(-8 95 60)">
          <rect x="49" y="38" width="95" height="68" rx="12" fill="#6540c1" />
          <rect x="45" y="34" width="95" height="68" rx="12" fill="#956afa" stroke="#f8f5ff" strokeWidth="2" />
          <path fill="#fff" d="M84 55L107 70L84 84Z" />
          <path d="M42 26L134 15" stroke="#563290" strokeWidth="15" />
          <path d="M42 26L134 15" stroke="white" strokeWidth="13" strokeDasharray="12 14" />
        </g>
        <path fill="white" d="M152 14l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
      </svg>
    );
  }

  if (kind === 'poster_prompt') {
    return (
      <svg className="discover-art" aria-hidden="true" preserveAspectRatio="xMidYMid slice" viewBox="0 0 190 120">
        <rect width="190" height="120" fill="#f9f2e4" />
        <circle cx="142" cy="36" r="21" fill="#e95d3c" />
        <path d="M12 96L74 34L104 34L168 96Z" fill="#2855b8" />
        <path d="M74 34L104 34L117 48L107 53L97 46L89 54L80 47L63 51Z" fill="#fffaf0" />
        <rect y="94" width="190" height="26" fill="#1e3c82" />
        <rect x="20" y="84" width="92" height="12" rx="3" fill="#e95d3c" />
        <path d="M28 88H42M50 88H64M72 88H86M94 88H104" stroke="#fff6e8" strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <span className={`discover-art discover-art-tile tile-${kind}`} aria-hidden="true">
      {kind === 'benefit' ? <Gift size={30} /> : kind === 'x_post' ? <XLogo /> : kind === 'github' ? <Box size={30} /> : <Braces size={30} />}
    </span>
  );
}
