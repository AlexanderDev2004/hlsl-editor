import { Locator } from '@effect/ui/testing'
import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'

import { App } from './main'
import type { Model } from './editor/model'

type SceneSteps = ReturnType<typeof HtmlScene.start>

type Step = (scene: SceneSteps) => void

type Expectation = {
  toExist: () => Step
  toBeAbsent: () => Step
  toHaveText: (text: string | RegExp) => Step
  toContainText: (text: string) => Step
  toHaveCount: (count: number) => Step
}

export const given =
  (model: Model): Step =>
  scene => {
    scene.given(model)
  }

export const text = (value: string) => Locator.text(value)

export const selector = (value: string) => {
  const classMatch = /^\.([\w-]+)$/.exec(value)
  if (classMatch) return Locator.className(classMatch[1]!)
  const ariaMatch = /^\[aria-label="([^"]+)"\]$/.exec(value)
  if (ariaMatch) return Locator.attr('aria-label', ariaMatch[1]!)
  return Locator.tag(value)
}

export const role = (
  value: Parameters<typeof HtmlLocator.role>[0],
  options?: Parameters<typeof HtmlLocator.role>[1],
) => HtmlLocator.role(value, options)

export const all = {
  selector,
}

export const first = (locator: Locator.Locator) =>
  Locator.make(`first ${locator.description}`, root => locator.all(root).slice(0, 1))

export const expect = (locator: Locator.Locator): Expectation => ({
  toExist: () => scene => {
    scene.expect(locator).toExist()
  },
  toBeAbsent: () => scene => {
    scene.expect(locator).toBeAbsent()
  },
  toHaveText: value => scene => {
    scene.expect(locator).toHaveText(value)
  },
  toContainText: value => scene => {
    scene
      .expect(locator)
      .toHaveText(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  },
  toHaveCount: count => scene => {
    scene.expect(locator).toHaveCount(count)
  },
})

export const expectAll = (locator: Locator.Locator): Expectation => ({
  toExist: () => scene => {
    scene.expect(locator).toExist()
  },
  toBeAbsent: () => scene => {
    scene.expect(locator).toBeAbsent()
  },
  toHaveText: value => scene => {
    scene.expect(locator).toHaveText(value)
  },
  toContainText: value => scene => {
    scene.expect(locator).toHaveText(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  },
  toHaveCount: count => scene => {
    scene.expect(locator).toHaveCount(count)
  },
})

export const click =
  (target: string | Locator.Locator): Step =>
  scene => {
    scene.click(target)
  }

export const doubleClick =
  (target: Locator.Locator): Step =>
  scene => {
    scene.click(target).click(target)
  }

export const type =
  (locator: Locator.Locator, value: string): Step =>
  scene => {
    scene.type(locator, value)
  }

export const scene = (...steps: ReadonlyArray<Step>) => {
  const scene = HtmlScene.start(App as any, {}) as SceneSteps
  for (const step of steps) step(scene)
}
