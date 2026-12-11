// One-shot side effects as Effect UI Commands. Definitions live beside the
// update that runs them; every failure is caught into a failure Message.

import { Effect, Schema } from 'effect'

import { Command } from '@effect/ui'

import { Message } from './message'
import { SETTINGS_KEY, STORAGE_KEY } from './model'
import { EXAMPLES, isExampleId } from './examples'

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null
    }
    return localStorage
  } catch {
    return null
  }
}

export const PersistGraph = Command.make(
  'PersistGraph',
  { args: { json: Schema.String } },
  ({ json }) =>
    Effect.sync(() => {
      const store = storage()
      if (store === null) {
        return Message.FailedPersistGraph({
          reason: 'Browser storage is unavailable.',
        })
      }
      store.setItem(STORAGE_KEY, json)
      return Message.CompletedPersistGraph()
    }).pipe(
      Effect.catch(error =>
        Effect.succeed(Message.FailedPersistGraph({ reason: String(error) })),
      ),
    ),
)

export const LoadInitialGraph = Command.make('LoadInitialGraph', {}, () =>
  Effect.sync(() => {
    const params = new URLSearchParams(window.location.search)
    const exampleId = params.get('example')
    if (isExampleId(exampleId)) {
      const requestedTarget = params.get('target')
      const target =
        requestedTarget === 'hlsl' || requestedTarget === 'glsl'
          ? requestedTarget
          : null
      params.delete('example')
      params.delete('target')
      const search = params.toString()
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${search === '' ? '' : `?${search}`}${window.location.hash}`,
      )
      return Message.CompletedLoadExample({
        json: EXAMPLES[exampleId].text,
        name: EXAMPLES[exampleId].label,
        target,
      })
    }
    const store = storage()
    if (store === null) {
      return Message.CompletedLoadEmpty()
    }
    const json = store.getItem(STORAGE_KEY)
    if (json === null || json === '') {
      return Message.CompletedLoadEmpty()
    }
    return Message.CompletedLoadGraph({ json })
  }).pipe(
    Effect.catch(error =>
      Effect.succeed(Message.FailedLoadGraph({ reason: String(error) })),
    ),
  ),
)

export const LoadSettings = Command.make('LoadSettings', {}, () =>
  Effect.sync(() => {
    const store = storage()
    if (store === null) {
      return Message.CompletedLoadSettingsEmpty()
    }
    const json = store.getItem(SETTINGS_KEY)
    if (json === null || json === '') {
      return Message.CompletedLoadSettingsEmpty()
    }
    return Message.CompletedLoadSettings({ json })
  }).pipe(
    Effect.catch(error =>
      Effect.succeed(Message.FailedLoadSettings({ reason: String(error) })),
    ),
  ),
)

export const PersistSettings = Command.make(
  'PersistSettings',
  { args: { json: Schema.String } },
  ({ json }) =>
    Effect.sync(() => {
      const store = storage()
      if (store === null) {
        return Message.FailedPersistSettings({
          reason: 'Browser storage is unavailable.',
        })
      }
      store.setItem(SETTINGS_KEY, json)
      return Message.CompletedPersistSettings()
    }).pipe(
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedPersistSettings({ reason: String(error) }),
        ),
      ),
    ),
)

// The learning hub is a static page shipped from apps/web/public. Opening it
// from a command keeps update pure and avoids an effectful view handler.
export const OpenLearn = Command.make('OpenLearn', {}, () =>
  Effect.sync(() => {
    window.open('./learn.html', '_blank', 'noopener,noreferrer')
    return Message.CompletedOpenLearn()
  }).pipe(Effect.catch(() => Effect.succeed(Message.CompletedOpenLearn()))),
)

export const DownloadJson = Command.make(
  'DownloadJson',
  { args: { json: Schema.String, filename: Schema.String } },
  ({ json, filename }) =>
    Effect.sync(() => {
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      return Message.CompletedExport()
    }).pipe(Effect.catch(() => Effect.succeed(Message.CompletedExport()))),
)

function pickJsonFile(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.style.display = 'none'
    const finish = (file: File | null) => {
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => finish(null))
    document.body.appendChild(input)
    input.click()
  })
}

export const PickImportFile = Command.make(
  'PickImportFile',
  {},
  () =>
    Effect.tryPromise({
      try: pickJsonFile,
      catch: error => String(error),
    }).pipe(
      Effect.flatMap((file): Effect.Effect<Message> => {
        if (file === null) {
          return Effect.succeed(Message.CancelledImportFile())
        }
        return Effect.tryPromise({
          try: () => file.text(),
          catch: error => String(error),
        }).pipe(
          Effect.map(text => Message.CompletedImportFile({ text })),
          Effect.catch(error =>
            Effect.succeed(Message.FailedImportFile({ reason: String(error) })),
          ),
        )
      }),
      Effect.catch(error =>
        Effect.succeed(Message.FailedImportFile({ reason: String(error) })),
      ),
    ) as Effect.Effect<Message>,
)

export const CopyShader = Command.make(
  'CopyShader',
  { args: { code: Schema.String, target: Schema.String } },
  ({ code, target }) =>
    Effect.tryPromise({
      try: () => navigator.clipboard.writeText(code),
      catch: error => String(error),
    }).pipe(
      Effect.map(() => Message.CompletedCopyShader({ target })),
      Effect.catch(error =>
        Effect.succeed(Message.FailedCopyShader({ reason: String(error) })),
      ),
    ),
)
