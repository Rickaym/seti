const CALM_VARIANT = /(?:^|[\s'"`:])calm:/

/** @type {import('eslint').Rule.RuleModule} */
export const noCalmVariant = {
  meta: {
    type: 'problem',
    docs: { description: 'Classes are plain Tailwind classes; the retired `calm:` variant no longer exists.' },
    schema: [],
    messages: {
      calm: 'Drop the `calm:` prefix: Seti has one interface, so the plain class applies everywhere.',
    },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value === 'string' && CALM_VARIANT.test(node.value)) {
          context.report({ node, messageId: 'calm' })
        }
      },
      TemplateElement(node) {
        if (CALM_VARIANT.test(node.value.raw)) {
          context.report({ node, messageId: 'calm' })
        }
      },
    }
  },
}
