// Compatibility layer that keeps the existing builder-style view code while
// rendering through Effect UI. The view calls `h.div([attrs], [children])`;
// this adapter applies those attributes and children to Effect UI builders.

import { Option } from 'effect'

import { Html as EffectHtml } from '@effect/ui/html'

export type Html = unknown
export type Document = Readonly<{ title: string; body: Html }>

interface Builder {
  class(...tokens: ReadonlyArray<string>): Builder
  style(value: Readonly<Record<string, string>>): Builder
  value(value: string): Builder
  attr(name: string, value: unknown): Builder
  on(name: string, handler: unknown): Builder
  children(...children: ReadonlyArray<unknown>): Builder
  key(key: string): Builder
}

type Attribute<Message> = Readonly<{
  _tag: string
  value?: unknown
  message?: Message
  f?: (...args: ReadonlyArray<never>) => unknown
}>

type ElementFn<Message> = (
  attrs?: ReadonlyArray<Attribute<Message>>,
  children?: ReadonlyArray<Html>,
) => Html

type Tag =
  | 'aside'
  | 'b'
  | 'br'
  | 'button'
  | 'canvas'
  | 'circle'
  | 'defs'
  | 'div'
  | 'g'
  | 'input'
  | 'label'
  | 'line'
  | 'li'
  | 'linearGradient'
  | 'nav'
  | 'option'
  | 'path'
  | 'pattern'
  | 'polygon'
  | 'pre'
  | 'rect'
  | 'section'
  | 'select'
  | 'span'
  | 'stop'
  | 'svg'
  | 'text'
  | 'textarea'
  | 'ul'

type AttrFn<Message> = (value: string) => Attribute<Message>

export type HtmlBuilder<Message> = {
  readonly [K in Tag]: ElementFn<Message>
} & {
  readonly empty: Html
  readonly keyed: (
    tag: Tag,
  ) => (
    key: string,
    attrs?: ReadonlyArray<Attribute<Message>>,
    children?: ReadonlyArray<Html>,
  ) => Html
  readonly Class: (value: string) => Attribute<Message>
  readonly Style: (
    value: Readonly<Record<string, string>>,
  ) => Attribute<Message>
  readonly Value: (value: string) => Attribute<Message>
  readonly Spellcheck: (value: boolean) => Attribute<Message>
  readonly Autofocus: (value: boolean) => Attribute<Message>
  readonly OnClick: (message: Message) => Attribute<Message>
  readonly OnDoubleClick: (message: Message) => Attribute<Message>
  readonly OnContextMenu: (message: Message) => Attribute<Message>
  readonly OnMouseEnter: (message: Message) => Attribute<Message>
  readonly OnMouseLeave: (message: Message) => Attribute<Message>
  readonly OnInput: (f: (value: string) => Message) => Attribute<Message>
  readonly OnChange: (f: (value: string) => Message) => Attribute<Message>
  readonly OnPointerMove: (
    f: (
      screenX: number,
      screenY: number,
      pointerType: string,
    ) => Option.Option<Message>,
  ) => Attribute<Message>
  readonly OnPointerDown: (
    f: (
      pointerType: string,
      button: number,
      screenX: number,
      screenY: number,
      timeStamp: number,
      clientX: number,
      clientY: number,
      pointerId: number,
      target: EventTarget | null,
    ) => Option.Option<Message>,
  ) => Attribute<Message>
  readonly OnPointerUp: (
    f: (
      screenX: number,
      screenY: number,
      pointerType: string,
      timeStamp: number,
    ) => Option.Option<Message>,
  ) => Attribute<Message>
} & {
  readonly [
    K in
      | 'AriaLabel'
      | 'AriaPressed'
      | 'Cursor'
      | 'Cx'
      | 'Cy'
      | 'D'
      | 'Fill'
      | 'FillOpacity'
      | 'FontFamily'
      | 'FontSize'
      | 'FontWeight'
      | 'Height'
      | 'Id'
      | 'Max'
      | 'Min'
      | 'Offset'
      | 'PatternUnits'
      | 'Placeholder'
      | 'PointerEvents'
      | 'Points'
      | 'R'
      | 'Rx'
      | 'Step'
      | 'StopColor'
      | 'Stroke'
      | 'StrokeDasharray'
      | 'StrokeLinecap'
      | 'StrokeOpacity'
      | 'StrokeWidth'
      | 'TextAnchor'
      | 'Title'
      | 'Transform'
      | 'Type'
      | 'ViewBox'
      | 'Width'
      | 'X'
      | 'X1'
      | 'X2'
      | 'Y'
      | 'Y1'
      | 'Y2'
  ]: AttrFn<Message>
}

const SPECIAL_ATTRIBUTES: Readonly<Record<string, string>> = {
  ViewBox: 'viewBox',
  PatternUnits: 'patternUnits',
}

function attributeName(tag: string): string {
  if (SPECIAL_ATTRIBUTES[tag] !== undefined) {
    return SPECIAL_ATTRIBUTES[tag]
  }
  return tag.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

function unwrapOption<Message>(
  value: Option.Option<Message>,
): Message | undefined {
  return Option.isSome(value) ? value.value : undefined
}

function applyAttribute<Message>(
  builder: Builder,
  attribute: Attribute<Message>,
  tag: string,
): Builder {
  switch (attribute._tag) {
    case 'Class':
      return builder.class(String(attribute.value))
    case 'Style':
      return builder.style(attribute.value as Record<string, string>)
    case 'Value':
      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        return builder.value(String(attribute.value))
      }
      return builder.attr('value', String(attribute.value))
    case 'Spellcheck':
      return builder.attr('spellcheck', String(attribute.value))
    case 'Autofocus':
      return builder.attr(
        'autofocus',
        attribute.value === true ? '' : undefined,
      )
    case 'OnClick':
      return builder.on('click', attribute.message)
    case 'OnDoubleClick':
      return builder.on('dblclick', attribute.message)
    case 'OnContextMenu':
      return builder.on('contextmenu', attribute.message)
    case 'OnMouseEnter':
      return builder.on('pointerenter', attribute.message)
    case 'OnMouseLeave':
      return builder.on('pointerleave', attribute.message)
    case 'OnInput':
      return builder.on('input', (event: { value: string }) =>
        (attribute.f as unknown as (value: string) => Message | undefined)(
          event.value,
        ),
      )
    case 'OnChange':
      return builder.on('change', (event: { value: string }) =>
        (attribute.f as unknown as (value: string) => Message | undefined)(
          event.value,
        ),
      )
    case 'OnPointerMove':
      return builder.on(
        'pointermove',
        (event: { x: number; y: number; pointerType: string }) =>
          unwrapOption(
            (
              attribute.f as (
                ...args: ReadonlyArray<never>
              ) => Option.Option<Message>
            )(event.x as never, event.y as never, event.pointerType as never),
          ),
      )
    case 'OnPointerDown':
      return builder.on(
        'pointerdown',
        (event: {
          button: number
          x: number
          y: number
          pointerId: number
          pointerType: string
        }) =>
          unwrapOption(
            (
              attribute.f as (
                ...args: ReadonlyArray<never>
              ) => Option.Option<Message>
            )(
              event.pointerType as never,
              event.button as never,
              event.x as never,
              event.y as never,
              0 as never,
              event.x as never,
              event.y as never,
              event.pointerId as never,
              null as never,
            ),
          ),
      )
    case 'OnPointerUp':
      return builder.on(
        'pointerup',
        (event: { x: number; y: number; pointerType: string }) =>
          unwrapOption(
            (
              attribute.f as (
                ...args: ReadonlyArray<never>
              ) => Option.Option<Message>
            )(
              event.x as never,
              event.y as never,
              event.pointerType as never,
              0 as never,
            ),
          ),
      )
    default:
      return builder.attr(
        attributeName(attribute._tag),
        String(attribute.value),
      )
  }
}

function applyAttributes<Message>(
  builder: Builder,
  attributes: ReadonlyArray<Attribute<Message>> | undefined,
  tag: string,
): Builder {
  let next = builder
  for (const attribute of attributes ?? []) {
    next = applyAttribute(next, attribute, tag)
  }
  return next
}

function build<Message>(
  h: EffectHtml.H<Message>,
  tag: string,
  attrs?: ReadonlyArray<Attribute<Message>>,
  children?: ReadonlyArray<Html>,
): Builder {
  const effectTag = tag === 'text' ? 'svgText' : tag
  const root = (h as unknown as Record<string, Builder>)[effectTag]
  if (root === undefined) {
    throw new Error(`Unknown HTML tag: ${effectTag}`)
  }
  let builder = applyAttributes(root, attrs, tag)
  if (children !== undefined && children.length > 0) {
    builder = builder.children(...children)
  }
  return builder
}

export function legacyH<Message>(
  h: EffectHtml.H<Message>,
): HtmlBuilder<Message> {
  const makeTag =
    (tag: Tag): ElementFn<Message> =>
    (attrs, children) =>
      build(h, tag, attrs, children)

  const makeAttribute =
    (tag: string) =>
    (...args: ReadonlyArray<unknown>) => {
      if (tag === 'Class') {
        return { _tag: tag, value: args[0] }
      }
      if (
        tag === 'OnClick' ||
        tag === 'OnDoubleClick' ||
        tag === 'OnContextMenu' ||
        tag === 'OnMouseEnter' ||
        tag === 'OnMouseLeave'
      ) {
        return { _tag: tag, message: args[0] }
      }
      if (tag.startsWith('On')) {
        return { _tag: tag, f: args[0] }
      }
      return { _tag: tag, value: args[0] }
    }

  const tags: ReadonlyArray<Tag> = [
    'aside',
    'b',
    'br',
    'button',
    'canvas',
    'circle',
    'defs',
    'div',
    'g',
    'input',
    'label',
    'line',
    'li',
    'linearGradient',
    'nav',
    'option',
    'path',
    'pattern',
    'polygon',
    'pre',
    'rect',
    'section',
    'select',
    'span',
    'stop',
    'svg',
    'text',
    'textarea',
    'ul',
  ]

  return new Proxy({} as HtmlBuilder<Message>, {
    get: (_target, property: string | symbol) => {
      if (property === 'empty') {
        return null
      }
      if (property === 'keyed') {
        return (tag: Tag) =>
          (
            key: string,
            attrs?: ReadonlyArray<Attribute<Message>>,
            children?: ReadonlyArray<Html>,
          ) =>
            build(h, tag, attrs, children).key(key)
      }
      if (typeof property !== 'string') {
        return undefined
      }
      if (tags.includes(property as Tag)) {
        return makeTag(property as Tag)
      }
      return makeAttribute(property)
    },
  })
}
