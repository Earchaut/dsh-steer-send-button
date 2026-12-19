/**
 * Composer Ctrl+Enter remap plus a steer button beside Send.
 *
 * The shipped composer spends the Cmd/Ctrl+Enter chord on the accelerated
 * delivery gesture: on a running turn it resolves to the Queue/Steer mode
 * opposite of plain Enter (Steer by default), and on an empty draft it steers
 * every still-pending queued message. This plugin keeps that gesture but moves
 * it behind a small button that the composer activity seat places immediately
 * before Stop and Send:
 *
 * - Ctrl/Cmd+Enter in the composer inserts a line break instead. The chord is
 *   swallowed in the document capture phase, before the Lexical root keymap
 *   sees it, and replayed as the composer's own Shift+Enter gesture, which is
 *   the shipped way to insert a line break.
 * - The button replays the accelerated gesture used by the old chord (a
 *   synthetic Cmd/Ctrl+Enter over the same editor), so the shipped submission
 *   policy, busy-Enter preference, draft freezing, attachments, and notices all
 *   keep working unchanged.
 *
 * Two cases deliberately keep the shipped chord: a draft without plain text
 * (an empty composer — the placeholder advertises the empty-draft queue-steer
 * gesture on exactly that chord — and an attachment-only draft), and WebKit
 * engines (Safari, iOS), whose plain-text Enter handling defers to a native
 * default action that a replayed keydown does not have — swallowing the chord
 * there would make it a dead key. Synthetic events (isTrusted === false,
 * produced here) always bypass the interceptor.
 */
window.__ModuleLoader__.load({
  id: '@local/steer-send',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Locale namespace owned by this plugin (buttons, tooltips, state copy). */
    const NS = 'steer-send';
    /** Marks this plugin's stylesheet for cleanup and debugging. */
    const STYLE_MARKER = 'steer-send';
    /** Composer card and the shell's Lexical editable surface markers. */
    const COMPOSER_CARD = '[data-composer-card]';
    const COMPOSER_INPUT = '[data-composer-input]';
    /** Toolbar wrapper and button classes; prefixed to avoid collisions. */
    const ANCHOR_CLASS = 'dsh-steer-send-anchor';
    const BUTTON_CLASS = 'dsh-steer-send-button';
    /** Visually hidden element carrying the disabled reason to assistive tech. */
    const REASON_CLASS = 'dsh-steer-send-reason';

    const zh = {
      'steer.label': '插话发送',
      'steer.title': '插话发送：不打断当前回合（Ctrl+Enter 已改为换行）',
      'steer.title.plain': '插话发送：不打断当前回合',
      'steer.idle': '仅运行中可插话发送',
      'steer.unsupported': '当前子代理不支持插话',
      'steer.locked': '输入框当前不可用',
      'steer.frozen': '正在处理上一条消息，等输入框恢复后再插话',
      'steer.claimed': '先完成输入中的命令',
      'steer.empty': '输入内容后可插话发送',
    };
    const en = {
      'steer.label': 'Steer message',
      'steer.title': 'Steer message without interrupting the run (Ctrl+Enter now inserts a line break)',
      'steer.title.plain': 'Steer message without interrupting the run',
      'steer.idle': 'Steering is available only while the agent is running',
      'steer.unsupported': 'This subagent does not accept steering',
      'steer.locked': 'The composer is not available right now',
      'steer.frozen': 'A submission is being processed; steer again when the composer is ready',
      'steer.claimed': 'Finish the command in the composer first',
      'steer.empty': 'Type a message to steer',
    };

    /** Composer-toolbar geometry, mirroring the host's secondary 28px circle controls. */
    const CSS = `
.${ANCHOR_CLASS} {
  display: inline-flex;
  flex: none;
}
.${BUTTON_CLASS} {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-specific-selector, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  transition: background-color 100ms ease, color 100ms ease;
}
.${BUTTON_CLASS}:not(:disabled) {
  color: var(--dsw-alias-state-business-primary);
}
@media (hover: hover) {
  .${BUTTON_CLASS}:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-alias-bg-layer-2));
  }
}
.${BUTTON_CLASS}:disabled {
  opacity: 0.5;
  cursor: default;
}
.${BUTTON_CLASS}:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.${BUTTON_CLASS} svg {
  display: block;
  pointer-events: none;
}
.${REASON_CLASS} {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
`;

    /**
     * Resolve the live composer editable that owns one key event.
     * @param target - the keydown target.
     * @returns the bound, editable Lexical surface, or null outside the composer.
     */
    function composerSurface(target) {
      if (!(target instanceof Element)) return null;
      const surface = target.closest(COMPOSER_INPUT);
      if (!(surface instanceof HTMLElement)) return null;
      // The inert, blocked, and no-session composers render the same div with
      // contentEditable="false"; their keymap is unbound, so leave them alone.
      return surface.getAttribute('contenteditable') === 'true' ? surface : null;
    }

    /**
     * Whether the composer already holds text (a chip-only draft counts as
     * filled: reference chips render their label inside the editable).
     * @param surface - the composer editable.
     * @returns true when inserting a line break is meaningful.
     */
    function hasDraftText(surface) {
      return (surface.textContent ?? '').trim() !== '';
    }

    /**
     * Replay one Enter gesture into the Lexical surface. Lexical listens for
     * keydown on this element, so a synthetic event runs the shipped keymap
     * exactly like the physical chord; this plugin's own interceptor ignores
     * untrusted events, so the replay is never swallowed.
     * @param surface - the composer editable.
     * @param modifiers - which Enter gesture to replay.
     */
    function replayEnter(surface, modifiers) {
      surface.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, composed: true, view: window, ...modifiers,
      }));
    }

    /**
     * Mirror the engine set whose `@lexical/plain-text` Enter handler returns
     * false and relies on the browser's own default action (Safari, iOS, and
     * non-Chrome Apple WebKit, when InputEvent target ranges exist). A replayed
     * keydown has no default action there, so the chord must keep its shipped
     * behavior instead of being swallowed.
     * @returns true when the newline remap must stand down.
     */
    const nativeEnterEngine = (() => {
      let cached;
      return () => {
        if (cached !== undefined) return cached;
        cached = false;
        if (typeof navigator === 'undefined' || typeof window === 'undefined') return cached;
        const ua = navigator.userAgent;
        const platform = navigator.platform ?? '';
        let beforeInput = false;
        try { beforeInput = 'InputEvent' in window && 'getTargetRanges' in new InputEvent('input'); } catch (_error) { beforeInput = false; }
        if (!beforeInput) return cached;
        const chrome = /^(?=.*Chrome).*/i.test(ua);
        const ios = /iPad|iPhone|iPod/.test(ua);
        const safari = /Version\/[\d.]+.*Safari/.test(ua) && !/Android/.test(ua);
        const appleWebkit = /AppleWebKit\/[\d.]+/.test(ua) && /Mac|iPod|iPhone|iPad/.test(platform) && !chrome;
        cached = ios || safari || appleWebkit;
        return cached;
      };
    })();

    /**
     * Steer the current draft: the shipped accelerated (Cmd/Ctrl+Enter) gesture,
     * which resolves to Steer on a running turn under the default busy-Enter
     * preference. It clears the draft, freezes it during flight, and surfaces
     * host refusals through the composer's own notices.
     */
    function SteerButton({ useSession, useInput, locked, t }) {
      const buttonRef = React.useRef(null);
      const reasonId = React.useId();
      const running = useSession(s => s.running) === true;
      const subagent = useSession(s => s.subagent) ?? null;
      const input = useInput(s => s);
      const steeringAvailable = subagent === null || subagent.address.mode === 'continuable';
      const draft = input?.draft ?? '';
      const attachments = input?.attachmentIds.length ?? 0;
      const phase = input?.phase ?? 'plain';
      const textFilled = draft.trim() !== '';
      const filled = textFilled || attachments > 0;
      const frozen = phase === 'adjudicating' || phase === 'submitting' || phase === 'sending';
      const ready = !locked && running && steeringAvailable && phase === 'plain' && filled;
      const reason = locked
        ? t('steer.locked')
        : !running
          ? t('steer.idle')
          : !steeringAvailable
            ? t('steer.unsupported')
            : frozen
              ? t('steer.frozen')
              : phase === 'claimed'
                ? t('steer.claimed')
                : t('steer.empty');
      // Mention the newline remap only where it actually applies to this draft:
      // WebKit keeps the chord, and an attachment-only draft keeps it too.
      const title = ready
        ? textFilled && !nativeEnterEngine() ? t('steer.title') : t('steer.title.plain')
        : reason;

      const steer = () => {
        const button = buttonRef.current;
        const card = button === null ? null : button.closest(COMPOSER_CARD);
        const surface = card === null ? null : card.querySelector(COMPOSER_INPUT);
        if (surface === null) return;
        replayEnter(surface, { ctrlKey: true });
      };

      return h('span', { className: ANCHOR_CLASS, title },
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: BUTTON_CLASS,
          'aria-label': t('steer.label'),
          'aria-describedby': ready ? undefined : reasonId,
          disabled: !ready,
          // Pressing this control must not move the caret: the replay reads the
          // editor's own selection through Lexical's stored state.
          onMouseDown: (event) => { event.preventDefault(); },
          onClick: steer,
        }, h('svg', {
          viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, focusable: 'false',
        },
        h('path', {
          d: 'M2.2 13.2C2.2 9 5.6 5.6 9.8 5.6H12.2',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M9.7 2.9 13 5.6 9.7 8.3',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
        }))),
        ready ? null : h('span', { id: reasonId, className: REASON_CLASS }, reason));
    }

    /**
     * Register the button in the composer's activity seat. That seat is a
     * single slot shared with the optional voice-input bundle; when another
     * registration already holds priority 0, fall back to the additive list
     * slot that precedes the model selector, so the button still appears.
     */
    function registerButton(ctx) {
      try {
        return ctx.slots.register({ name: 'conversation.input.activity', locale: NS }, SteerButton);
      } catch (error) {
        // Only an equal-priority occupant of the single activity seat is
        // recoverable here; real registration faults must stay visible.
        if (!(error instanceof Error) || !error.message.includes('already has a registration')) throw error;
        return ctx.slots.register({ name: 'conversation.input.right', id: 'steer-send', locale: NS }, SteerButton);
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'steer-send: dictionaries');

        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.pluginCss = STYLE_MARKER;
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => { style.remove(); };
        }, 'steer-send: button stylesheet');

        ctx.effect(() => {
          /** Move the Cmd/Ctrl+Enter chord from accelerated delivery to a line break. */
          const onKeyDown = (event) => {
            // Only the physical chord reaches this path; our own replays are untrusted.
            if (event.isTrusted !== true || event.key !== 'Enter') return;
            if (!(event.ctrlKey || event.metaKey)) return;
            // Leave AltGr, Shift combos, and the both-modifiers chord to the
            // shipped keymap, which already treats them as consumed no-ops.
            if (event.altKey || event.shiftKey || (event.ctrlKey && event.metaKey)) return;
            // The IME owns a composition-closing Enter (Safari reports keyCode 229).
            if (event.isComposing === true || event.keyCode === 229) return;
            const surface = composerSurface(event.target);
            if (surface === null || !hasDraftText(surface)) return;
            // WebKit's plain-text Enter needs the browser's native default
            // action, which a replay cannot provide; keep the shipped chord.
            if (nativeEnterEngine()) return;
            event.preventDefault();
            event.stopPropagation();
            if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
            replayEnter(surface, { shiftKey: true });
          };
          document.addEventListener('keydown', onKeyDown, true);
          return () => { document.removeEventListener('keydown', onKeyDown, true); };
        }, 'steer-send: Ctrl+Enter inserts a line break');

        ctx.slots.inject('conversation.input.activity', () => registerButton(ctx));
      },
    };
  },
});
