import customTilingGrid from '../../../../examples/custom-tiling-grid.json'
import litMaterial from '../../../../examples/lit-material.json'
import tilingGrid from '../../../../examples/tiling-grid.json'

export const EXAMPLES = {
  'tiling-grid': {
    label: 'Tiling Grid',
    text: JSON.stringify(tilingGrid),
  },
  'custom-tiling-grid': {
    label: 'Custom HLSL',
    text: JSON.stringify(customTilingGrid),
  },
  'lit-material': {
    label: 'Lit Material',
    text: JSON.stringify(litMaterial),
  },
} as const

export type ExampleId = keyof typeof EXAMPLES

export function isExampleId(value: string | null): value is ExampleId {
  return value !== null && value in EXAMPLES
}
