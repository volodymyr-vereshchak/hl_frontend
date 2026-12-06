import { ReferenceArea } from 'recharts'
import {
  FORECAST_AREA_Z,
  forecastAreaFill,
  forecastAreaSpans,
  trimForecastBox,
  type ForecastAreaSpan,
} from './forecastSplit'

interface BoxProps {
  x?: number
  y?: number
  width?: number
  height?: number
  fill?: string
  fillOpacity?: number
  clipPath?: string
}

/**
 * The forecast-weather shading of «Аналіз» and «За лініями»: one
 * ReferenceArea per run of forecast days, each day covered over its whole
 * slot (see forecastAreaSpans). Returned as an array — recharts takes the
 * elements as direct chart children.
 */
export function forecastAreas(
  days: string[],
  forecast: boolean[],
  dark: boolean,
  yAxisId?: string,
) {
  return forecastAreaSpans(days, forecast).map((span) => (
    <ReferenceArea
      key={`fc${span.x1}${span.x2}`}
      {...(yAxisId != null ? { yAxisId } : {})}
      x1={span.x1}
      x2={span.x2}
      fill={forecastAreaFill(dark)}
      stroke="none"
      ifOverflow="visible"
      zIndex={FORECAST_AREA_Z}
      shape={(p: BoxProps) => <ForecastBox span={span} {...p} />}
    />
  ))
}

function ForecastBox({ span, x = 0, y = 0, width = 0, height = 0, fill, fillOpacity, clipPath }: BoxProps & { span: ForecastAreaSpan }) {
  const box = trimForecastBox(span, x, width)
  return (
    <rect
      x={box.x}
      y={y}
      width={box.width}
      height={height}
      fill={fill}
      fillOpacity={fillOpacity}
      clipPath={clipPath}
      className="recharts-reference-area-rect"
    />
  )
}
