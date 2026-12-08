// Global keyboard shortcuts. The binding table is rebuilt from the Model's
// keymap so users can rebind commands in Settings. Typing inside inputs is
// ignored, and while a shortcut is being recorded the next key press is
// captured instead of running its command.

import { Option } from 'effect'

import { HtmlSubscription } from '@effect/ui/html'

import { Message } from './message'
import type { Model } from './model'
import {
  SHORTCUT_COMMANDS,
  bindingFor,
  bindingFromKeyEvent,
  bindingsEqual,
} from './shortcuts'

const SHORTCUT_MESSAGES: Record<string, () => Message> = {
  delete: () => Message.PressedDelete(),
  deleteAlt: () => Message.PressedDelete(),
  copy: () => Message.PressedCopy(),
  paste: () => Message.PressedPaste(),
  group: () => Message.PressedGroupSelection(),
  ungroup: () => Message.PressedUngroupSelection(),
  undo: () => Message.PressedUndo(),
  redo: () => Message.PressedRedo(),
  redoAlt: () => Message.PressedRedo(),
  settings: () => Message.PressedSettings(),
}

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  return /Mac|iPhone|iPad|iPod/.test(navigator.userAgent)
}

function recordingMessage(
  key: string,
  ctrlKey: boolean,
  metaKey: boolean,
  altKey: boolean,
  shiftKey: boolean,
): Message | undefined {
  if (key === 'Escape' && !ctrlKey && !metaKey && !altKey && !shiftKey) {
    return Message.CancelledShortcutRecording()
  }
  if (
    key === '' ||
    key === 'Shift' ||
    key === 'Control' ||
    key === 'Alt' ||
    key === 'Meta'
  ) {
    return undefined
  }
  return Message.CapturedShortcut({
    key,
    ctrlKey,
    metaKey,
    altKey,
    shiftKey,
    isApple: isApplePlatform(),
  })
}

export const subscriptions = (model: Model) => [
  HtmlSubscription.onDocument(
    'keydown',
    (event): Message | undefined => {
      if (event.repeat) {
        return undefined
      }
      const recording = Option.isSome(model.recordingAction)
      if (recording) {
        return recordingMessage(
          event.key,
          event.ctrl,
          event.meta,
          event.alt,
          event.shift,
        )
      }
      if (event.editable) {
        return undefined
      }
      if (event.key === 'Escape') {
        return Message.PressedEscape()
      }
      const binding = Option.getOrNull(
        bindingFromKeyEvent(
          {
            key: event.key,
            ctrlKey: event.ctrl,
            metaKey: event.meta,
            altKey: event.alt,
            shiftKey: event.shift,
          },
          isApplePlatform(),
        ),
      )
      if (binding === null) {
        return undefined
      }
      const command = SHORTCUT_COMMANDS.find(candidate => {
        if (candidate.id === 'settings') {
          return bindingsEqual(bindingFor(model.keymap, candidate), binding)
        }
        if (model.settingsOpen) {
          return false
        }
        return bindingsEqual(bindingFor(model.keymap, candidate), binding)
      })
      if (command === undefined) {
        return undefined
      }
      return SHORTCUT_MESSAGES[command.id]?.()
    },
    { preventDefault: true },
  ),
]
