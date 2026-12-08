// A small Story harness for the pure update function. It keeps the original
// test style (given/message/model/Command) without pulling in a UI runtime.

import type { Message } from './message'
import type { Model } from './model'

export interface PendingCommand {
  readonly name: string
  readonly args?: unknown
}

type UpdateReturn = Readonly<{
  model: Model
  commands?: ReadonlyArray<PendingCommand>
}>

type UpdateFn = (model: Model, message: Message) => UpdateReturn

interface StorySimulation {
  readonly model: Model
  readonly commands: ReadonlyArray<PendingCommand>
}

type Step = (simulation: StorySimulation, updateFn: UpdateFn) => StorySimulation

export const given =
  (model: Model): Step =>
  simulation => ({ ...simulation, model })

export const message =
  (message: Message): Step =>
  (simulation, updateFn) => {
    const result = updateFn(simulation.model, message)
    return {
      model: result.model,
      commands: [...simulation.commands, ...(result.commands ?? [])],
    }
  }

export const model =
  (assert: (model: Model) => void): Step =>
  simulation => {
    assert(simulation.model)
    return simulation
  }

function commandName(command: PendingCommand): string {
  return command.name
}

export const Command = {
  expectNone:
    (): Step =>
    simulation => {
      if (simulation.commands.length > 0) {
        throw new Error(
          `Expected no pending commands, got ${simulation.commands
            .map(commandName)
            .join(', ')}.`,
        )
      }
      return simulation
    },
  expectHas:
    (definition: { readonly name: string }): Step =>
    simulation => {
      if (!simulation.commands.some(command => command.name === definition.name)) {
        throw new Error(
          `Expected ${definition.name} in pending commands: ${simulation.commands
            .map(commandName)
            .join(', ')}.`,
        )
      }
      return simulation
    },
  expectArgs:
    (
      definition: { readonly name: string },
      assert: (args: unknown) => void,
    ): Step =>
    simulation => {
      const command = simulation.commands.find(
        candidate => candidate.name === definition.name,
      )
      if (command === undefined) {
        throw new Error(`No pending ${definition.name} command.`)
      }
      assert(command.args)
      return simulation
    },
  resolve:
    (
      definition: { readonly name: string },
      resultMessage: Message,
    ): Step =>
    (simulation, updateFn) => {
      const index = simulation.commands.findIndex(
        command => command.name === definition.name,
      )
      if (index < 0) {
        throw new Error(`No pending ${definition.name} command.`)
      }
      const remaining = simulation.commands.filter((_, i) => i !== index)
      const result = updateFn(simulation.model, resultMessage)
      return {
        model: result.model,
        commands: [...remaining, ...(result.commands ?? [])],
      }
    },
}

export function story(updateFn: UpdateFn, ...steps: ReadonlyArray<Step>): void {
  let simulation: StorySimulation = {
    model: undefined as unknown as Model,
    commands: [],
  }
  for (const step of steps) {
    simulation = step(simulation, updateFn)
  }
  if (simulation.commands.length > 0) {
    throw new Error(
      `Unresolved commands: ${simulation.commands.map(commandName).join(', ')}.`,
    )
  }
}
