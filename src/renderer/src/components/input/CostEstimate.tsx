import { AVAILABLE_MODELS, formatCost } from '../../types/api'
import type { ThinkingLevel } from '../../types/api'
import { THINKING_LABELS } from './OutputControls'

const number = (value: number): string => value.toLocaleString('de-DE')

/** The assumptions behind the estimate, read from the same table that computes it. */
function assumptions(thinkingLevel: ThinkingLevel): string {
  const { pricing } = AVAILABLE_MODELS[0]
  const tiers = Object.keys(pricing.imageTokens) as (keyof typeof pricing.imageTokens)[]
  return [
    `Schätzung nach fal.ai-Listenpreisen je 1 Mio. Tokens: $${pricing.inputPerMillion} Eingabe, $${pricing.outputTextPerMillion} Text und Denken, $${pricing.outputImagePerMillion} Bildausgabe.`,
    `Ein Bild entspricht ${tiers.map(tier => number(pricing.imageTokens[tier])).join(' / ')} Ausgabe-Tokens bei ${tiers.join(' / ')}.`,
    `Angenommen: ${number(pricing.thinkingTokens[thinkingLevel])} Denk-Tokens (${THINKING_LABELS[thinkingLevel]}), ${number(pricing.inputImageTokens)} Tokens je Referenzbild, ${number(pricing.svgTextTokens)} Text-Tokens für eine Vektorgrafik.`,
    'Der Listenpreis laut Token-Verbrauch steht nach der Generierung am Bild; abgerechnete Kosten liefert der Abgleich in Aktivität.',
  ].join('\n')
}

interface CostEstimateProps {
  /** List-price estimate in USD for the request as it would be sent. */
  costUsd: number
  thinkingLevel: ThinkingLevel
  /** A second, separately billed step that follows every finished image. */
  followUp?: { label: string; costUsd: number }
}

/** What the pending request is expected to cost. Always an estimate, never a charge. */
export function CostEstimate({ costUsd, thinkingLevel, followUp }: CostEstimateProps) {
  return (
    <span className="cost-note shrink-0 cursor-default" title={assumptions(thinkingLevel)} aria-label={`Kostenschätzung: ca. ${formatCost(costUsd)} USD${followUp ? `, zusätzlich ca. ${formatCost(followUp.costUsd)} USD für ${followUp.label}` : ''}`}>
      ca. {formatCost(costUsd)}
      {followUp && <span className="animate-fade-up inline-block text-text-secondary">&nbsp;+ ca. {formatCost(followUp.costUsd)} {followUp.label}</span>}
    </span>
  )
}
