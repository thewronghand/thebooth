import { DOT_ICON_CELLS, dotIconColor, type DotIconTheme } from '@shared/dotIcon'

const DOT_THEMES: readonly DotIconTheme[] = ['terminal-light', 'terminal-dark']
const LINES = Array.from({ length: DOT_ICON_CELLS }, (_, index) => index)

function dotPaths(theme: DotIconTheme): [string, string][] {
  const paths = new Map<string, string>()
  for (const row of LINES) for (const column of LINES) {
    const color = dotIconColor(theme, column, row)
    if (color) paths.set(color, `${paths.get(color) ?? ''}M${column} ${row}h1v1h-1z`)
  }
  return [...paths]
}

const DOT_PATHS = DOT_THEMES.map((theme) => ({ theme, paths: dotPaths(theme) }))

export function AppIcon({ className = '' }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 1024 1024" className={`stage ${className}`}>
    <g data-app-icon="default">
      <rect x="32" y="32" width="960" height="960" rx="200" className="fill-brand-600" />
      <g transform="translate(243.2,243.2) scale(22.4)" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19v3" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><rect x="9" y="2" width="6" height="13" rx="3" /></g>
    </g>
    {DOT_PATHS.map(({ theme, paths }) => <g key={theme} data-app-icon={theme} transform={`scale(${1024 / DOT_ICON_CELLS})`} shapeRendering="crispEdges">{paths.map(([color, path]) => <path key={color} fill={color} d={path} />)}</g>)}
  </svg>
}
