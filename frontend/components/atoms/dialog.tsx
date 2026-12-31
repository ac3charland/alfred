'use client';

import { type VariantProps, cva } from 'class-variance-authority';
import { Dialog as DialogPrimitive } from 'radix-ui';
import * as React from 'react';
import { createPortal } from 'react-dom';

import { CloseButton } from '@/components/atoms/close-button';
import { useIsTyping } from '@/lib/hooks/use-is-typing';
import { MOBILE_QUERY, TOUCH_QUERY, useMediaQuery } from '@/lib/hooks/use-media-query';
import { type VisualViewportBox, useVisualViewport } from '@/lib/hooks/use-visual-viewport';
import { cn } from '@/lib/utils';

/**
 * The shared dim-and-blur overlay behind a modal. Defaults to `z-50`; pass `className`
 * (e.g. `z-[55]`) to override the stacking without re-pasting the blur/animation classes.
 * (The z-index differences across dialogs are intentional stacking — keep them.)
 */
const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/60 backdrop-blur-sm',
      'data-[state=open]:animate-in data-[state=closed]:animate-out',
      'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none',
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

// Re-export the unstyled structural pieces so call sites import the dialog parts from this
// one home rather than reaching back to `radix-ui` for `Dialog.Title` / `.Description` /
// `.Close`. (Title/Description/Close carry no shared styling — each site passes its own
// className — but routing them through the atom keeps the whole dialog surface in one import
// and off the raw Radix primitive.)
const DialogRoot = DialogPrimitive.Root;
const DialogPortal = DialogPrimitive.Portal;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogTitle = DialogPrimitive.Title;
const DialogDescription = DialogPrimitive.Description;
const DialogClose = DialogPrimitive.Close;
const DialogContent = DialogPrimitive.Content;

const dialogContentVariants = cva(
  cn(
    'fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2',
    'w-full rounded-2xl border border-border bg-surface p-6',
    'shadow-[0_0_40px_0_rgba(79,209,224,0.08)]',
    'data-[state=open]:animate-in data-[state=closed]:animate-out',
    'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none',
    // A card taller than the screen scrolls inside itself; body scroll is locked behind it.
    'max-h-[calc(100dvh-2rem)] overflow-y-auto',
  ),
  {
    variants: {
      maxWidth: {
        md: 'max-w-md',
        lg: 'max-w-lg',
        '2xl': 'max-w-2xl',
      },
    },
    defaultVariants: {
      maxWidth: 'md',
    },
  },
);

/** Lets a `FormDialog` know its content already draws a close, so it need not add its own. */
const DialogCloseRegistry = React.createContext<(() => () => void) | null>(null);

/**
 * The modal's "×" dismiss: the Radix `Close` wired (via `asChild`) to the shared
 * `CloseButton`'s `dialog` presentation, so every modal's close is one control — muted with a
 * teal focus ring, a ≥44px tap target on mobile, dense again at md+. Sits in the header row
 * opposite the title; pass `label` when "Close" isn't specific enough for the surface.
 */
export function DialogCloseButton({ label = 'Close' }: { label?: string | undefined }) {
  const register = React.useContext(DialogCloseRegistry);
  // Layout effect, so the fallback close is gone before the first paint.
  React.useLayoutEffect(() => register?.(), [register]);
  return (
    <DialogPrimitive.Close asChild>
      <CloseButton variant="dialog" aria-label={label}>
        <span aria-hidden="true">×</span>
      </CloseButton>
    </DialogPrimitive.Close>
  );
}

/** How far short of the visible viewport's top a bottom sheet stops at its tallest. */
const BOTTOM_SHEET_TOP_GAP_PX = 16;

/** The surface of a card rising from the bottom edge; its position is `bottomSheetPlacement`'s. */
const bottomSheetClass = cn(
  'fixed inset-x-0 z-50 mx-auto w-full',
  'rounded-t-2xl border border-b-0 border-border bg-surface',
  'shadow-[0_0_40px_0_rgba(79,209,224,0.08)] focus:outline-none',
  'pb-[env(safe-area-inset-bottom)]',
  'data-[state=open]:animate-in data-[state=closed]:animate-out',
  'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none',
);

/**
 * When the visible viewport changes and a text field inside `ref` has focus, scroll it into view:
 * the surface just resized under it. `nearest` scrolls no further than needed, and the browser's
 * own caret-following takes over as the user types. The first reading is not a change, so only a
 * later one schedules the scroll.
 */
function useScrollFocusedFieldIntoView(
  viewport: VisualViewportBox | null,
  ref: React.RefObject<HTMLElement | null>,
): void {
  const lastViewport = React.useRef(viewport);
  React.useEffect(() => {
    if (lastViewport.current === viewport) return;
    lastViewport.current = viewport;
    if (viewport === null) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return;
      if (ref.current?.contains(active) !== true) return;
      // `scrollIntoView` is unimplemented under jsdom, so feature-detect it.
      if (typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [viewport, ref]);
}

/**
 * Where a bottom sheet sits while its owner types: its bottom edge on the visible viewport's (iOS
 * doesn't shrink the layout viewport for the keyboard), never taller than what is visible less the
 * top gap. `undefined` otherwise, so the caller falls back to CSS: with no keyboard to clear, a
 * wrong reading can only push the sheet off the screen, as an iOS in-app browser's did (ALF-397).
 */
function bottomSheetPlacement(viewport: VisualViewportBox | null, typing: boolean) {
  if (viewport === null || !typing) return;
  return {
    // The gap between the layout viewport's bottom and the visible part's: the keyboard's
    // height on iOS, and 0 wherever the browser resizes the layout viewport instead.
    bottom: Math.max(0, globalThis.innerHeight - (viewport.offsetTop + viewport.height)),
    maxHeight: viewport.height - BOTTOM_SHEET_TOP_GAP_PX,
  };
}

export interface FormDialogProperties
  extends
    React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>,
    VariantProps<typeof dialogContentVariants> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Extra classes for the overlay — pass `z-[55]` here to match a deeper stacking context. */
  overlayClassName?: string;
  /** `false` drops the close button a touch device otherwise gets. Default `true`. */
  touchClose?: boolean;
}

/**
 * The shared modal scaffold: `Root → Portal → DialogOverlay → Content`, with the dialog's
 * width as a `maxWidth` variant and the common surface/animation classes baked in. Pass
 * `className` for per-dialog content tweaks (e.g. a scrollable `flex max-h-[85vh] flex-col`
 * body) and `overlayClassName` for the overlay's z-index. Controlled via `open` /
 * `onOpenChange`; forwards `onOpenAutoFocus` (and any other Content props).
 *
 * On a phone the card is instead a full-width sheet on the bottom of the screen, lifted while its
 * owner types so the keyboard never covers its actions. It is the same element either way:
 * rotating the phone must not remount a half-filled form.
 *
 * On touch a dialog whose content draws no {@link DialogCloseButton} gets one in a band above it.
 * It follows the content in the DOM so it never takes the initial focus from the first field.
 * `touchClose={false}` opts out, for a dialog with no padding to hold the band.
 */
export function FormDialog({
  open,
  onOpenChange,
  maxWidth,
  className,
  overlayClassName,
  touchClose = true,
  style,
  children,
  ...contentProps
}: FormDialogProperties) {
  const isPhone = useMediaQuery(MOBILE_QUERY);
  const isTouch = useMediaQuery(TOUCH_QUERY);
  const viewport = useVisualViewport();
  const contentRef = React.useRef<HTMLDivElement>(null);
  useScrollFocusedFieldIntoView(viewport, contentRef);
  const typing = useIsTyping(contentRef);
  const placement = isPhone ? bottomSheetPlacement(viewport, typing) : undefined;

  const [closeButtons, setCloseButtons] = React.useState(0);
  const registerClose = React.useCallback(() => {
    setCloseButtons((count) => count + 1);
    return () => {
      setCloseButtons((count) => count - 1);
    };
  }, []);
  const needsClose = touchClose && isTouch && closeButtons === 0;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogOverlay className={overlayClassName} />
        <DialogPrimitive.Content
          ref={contentRef}
          className={cn(
            isPhone
              ? cn(
                  bottomSheetClass,
                  'overflow-y-auto overscroll-contain p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]',
                  placement === undefined && 'bottom-0 max-h-[calc(100dvh-16px)]',
                )
              : dialogContentVariants({ maxWidth }),
            needsClose && 'pt-12',
            className,
            // Last, so a call site's desktop width cannot narrow the sheet.
            isPhone && 'max-w-none',
          )}
          style={placement === undefined ? style : { ...style, ...placement }}
          {...contentProps}
        >
          <DialogCloseRegistry value={registerClose}>{children}</DialogCloseRegistry>
          {needsClose && (
            <div className="absolute right-2 top-1">
              <DialogCloseButton />
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export interface FullScreenDialogProperties
  // `title` is ours (the header text), not the DOM's tooltip attribute.
  extends Omit<React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, 'title'> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The header text, which doubles as the dialog's accessible name. */
  title: React.ReactNode;
  /** Overrides the × dismiss's label when "Close" isn't specific enough for the surface. */
  closeLabel?: string | undefined;
  /**
   * What can be done with the document: in the header from `md` up, and below it in a bar at the
   * bottom, within a thumb's reach. The bar runs the other way round, so the action nearest the ×
   * on a desktop is the one furthest from the thumb's corner on a phone.
   */
  actions?: React.ReactNode;
  /** Extra classes for the overlay — pass `z-[55]` here to match a deeper stacking context. */
  overlayClassName?: string | undefined;
}

/**
 * A full-bleed modal: the same `Root → Portal → Overlay → Content` scaffold as `FormDialog`, but
 * the content **fills the viewport** rather than floating as a centred card — no centring
 * translate, no radius, no padding. Built for handing a cramped embedded document (a week plan,
 * a rendered spec) the whole screen on a phone.
 *
 * Height is `100dvh`, not `100vh`: on mobile the two differ by the browser's collapsing
 * toolbars, and `100vh` leaves the bottom of the document clipped behind them.
 *
 * The header is a compact title row with the shared × dismiss; `children` fill the remaining
 * space in a `min-h-0` flex column, so a `h-full` child (an iframe, a scroll container) gets
 * exactly the leftover height instead of overflowing the screen.
 */
export function FullScreenDialog({
  open,
  onOpenChange,
  title,
  closeLabel,
  actions,
  className,
  overlayClassName,
  children,
  ...contentProps
}: FullScreenDialogProperties) {
  const isPhone = useMediaQuery(MOBILE_QUERY);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogOverlay className={overlayClassName} />
        <DialogPrimitive.Content
          className={cn(
            'fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col bg-surface pt-[env(safe-area-inset-top)]',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none',
            className,
          )}
          // No description anywhere — silences the Radix warning without inventing prose.
          aria-describedby={undefined}
          {...contentProps}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2">
            <DialogPrimitive.Title
              className={cn(
                'font-serif text-lg text-foreground',
                actions !== undefined && 'min-w-0 flex-1 truncate',
              )}
            >
              {title}
            </DialogPrimitive.Title>
            {actions !== undefined && !isPhone && (
              <div className="flex shrink-0 items-center gap-2">{actions}</div>
            )}
            <DialogCloseButton label={closeLabel} />
          </div>
          <div className="min-h-0 flex-1">{children}</div>
          {actions !== undefined && isPhone && (
            <div
              data-testid="full-screen-actions"
              className="shrink-0 border-t border-border pb-[env(safe-area-inset-bottom)]"
            >
              <div className="flex flex-row-reverse items-center gap-2 px-4 py-2 empty:hidden *:flex-1">
                {actions}
              </div>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

interface SheetFooterContextValue {
  /** The footer element once it has mounted, `null` on the very first render. */
  element: HTMLElement | null;
  /** True while at least one editor holds the footer. */
  claimed: boolean;
  /** Take the footer for an editor; returns the release. */
  claim: () => () => void;
}

const SheetFooterContext = React.createContext<SheetFooterContextValue | null>(null);

/**
 * The sheet's footer element, for an editor that draws its own action bar there (a
 * `TextareaField`'s `actionsTarget`). `null` outside a sheet, and for the render before the
 * footer has mounted.
 */
export function useSheetFooterElement(): HTMLElement | null {
  return React.useContext(SheetFooterContext)?.element ?? null;
}

/**
 * Hold the sheet's footer while `active` and the calling component are mounted, which hides
 * the resting {@link SheetFooter} content so the editor's own bar has the footer to itself. A
 * no-op outside a sheet.
 */
export function useSheetFooterClaim(active: boolean): void {
  const claim = React.useContext(SheetFooterContext)?.claim;
  React.useEffect(() => {
    if (!active || claim === undefined) return;
    return claim();
  }, [active, claim]);
}

/**
 * The sheet's resting footer content (a story's action bar): portalled into the sheet's footer
 * element and, while an editor holds the footer, hidden — not unmounted. What lives in the bar
 * (a pending debounced write, a launch in flight, a menu's state) survives an editor opening and
 * closing, and the sheet has one bottom bar whatever is going on. Renders nothing outside a
 * {@link SheetDialog}.
 */
export function SheetFooter({ children }: { children: React.ReactNode }) {
  const sheet = React.useContext(SheetFooterContext);
  if (sheet?.element == null) return null;
  return createPortal(<div hidden={sheet.claimed}>{children}</div>, sheet.element);
}

export interface SheetDialogProperties extends React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Extra classes for the overlay — pass `z-[55]` here to match a deeper stacking context. */
  overlayClassName?: string | undefined;
}

/**
 * A full-bleed sheet sized to the part of the screen the user can see: the same
 * `Root → Portal → Overlay → Content` scaffold as `FormDialog`, but the content fills the
 * screen (no radius, border or padding) and, while a field inside has focus, tracks
 * `window.visualViewport`, so a phone's on-screen keyboard shortens it instead of covering its
 * lower half. That is what
 * {@link FullScreenDialog}'s `100dvh` cannot do: iOS Safari doesn't shrink `dvh` for the keyboard.
 * Otherwise the sheet is `top-0 h-[100dvh]`.
 *
 * `children` are the header and the scrolling body (`min-h-0 flex-1 overflow-y-auto`); after them
 * the sheet renders an always-present, `shrink-0` footer. A story's resting action bar goes there
 * through {@link SheetFooter}; an editor draws its own bar in it via {@link useSheetFooterElement}
 * and {@link useSheetFooterClaim}. Because the footer sits outside the scrolling body, scrolling
 * to the end always leaves the last line of the content above it.
 *
 * When the visible viewport changes and a text field inside has focus, the field is scrolled
 * into view — the sheet just resized under it.
 */
export function SheetDialog({
  open,
  onOpenChange,
  className,
  overlayClassName,
  style,
  children,
  ...contentProps
}: SheetDialogProperties) {
  const viewport = useVisualViewport();
  const contentRef = React.useRef<HTMLDivElement>(null);
  const visible = useIsTyping(contentRef) ? viewport : null;
  const [footer, setFooter] = React.useState<HTMLElement | null>(null);
  const [claims, setClaims] = React.useState(0);

  const claim = React.useCallback(() => {
    setClaims((count) => count + 1);
    return () => {
      setClaims((count) => count - 1);
    };
  }, []);
  const footerContext = React.useMemo(
    () => ({ element: footer, claimed: claims > 0, claim }),
    [footer, claims, claim],
  );

  useScrollFocusedFieldIntoView(viewport, contentRef);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogOverlay className={overlayClassName} />
        <DialogPrimitive.Content
          ref={contentRef}
          className={cn(
            'fixed inset-x-0 z-50 flex w-screen flex-col bg-surface pt-[env(safe-area-inset-top)]',
            visible === null && 'top-0 h-[100dvh]',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none',
            className,
          )}
          style={
            visible === null ? style : { ...style, top: visible.offsetTop, height: visible.height }
          }
          // No description anywhere — silences the Radix warning without inventing prose.
          aria-describedby={undefined}
          {...contentProps}
        >
          <SheetFooterContext value={footerContext}>
            {children}
            <div ref={setFooter} data-sheet-footer="" className="shrink-0" />
          </SheetFooterContext>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export interface BottomSheetDialogProperties extends React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The accessible name, rendered as a visually hidden title. */
  label: string;
  /** Extra classes for the overlay — pass `z-[55]` here to match a deeper stacking context. */
  overlayClassName?: string | undefined;
}

/**
 * A modal card that rises from the bottom of the screen: the same
 * `Root → Portal → Overlay → Content` scaffold as `FormDialog`, spanning the width up to 28rem
 * (centred beyond that, so a tablet gets a sheet rather than a banner), rounded on top only.
 *
 * While a field inside has focus, its bottom edge follows `window.visualViewport`: iOS
 * Safari does not shrink the layout viewport for the on-screen keyboard, so a plain `bottom-0`
 * sheet would sit underneath it the moment a field inside is focused. It is never taller than the
 * visible viewport less 16px. At any other time it rests on `bottom-0`, capped by `100dvh`.
 *
 * `children` are laid out in a flex column, so a caller can pin a header and footer and give the
 * middle region `min-h-0 flex-1 overflow-y-auto` to scroll when the content does not fit.
 *
 * On opening, focus goes to the sheet itself rather than its first field: on a phone, focusing a
 * field raises the keyboard (or a picker) before the owner has asked for one.
 */
export function BottomSheetDialog({
  open,
  onOpenChange,
  label,
  className,
  overlayClassName,
  style,
  onOpenAutoFocus,
  children,
  ...contentProps
}: BottomSheetDialogProperties) {
  const viewport = useVisualViewport();
  const contentRef = React.useRef<HTMLDivElement>(null);

  useScrollFocusedFieldIntoView(viewport, contentRef);
  const placement = bottomSheetPlacement(viewport, useIsTyping(contentRef));

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        {/* Marked, so a surface under the sheet doesn't read a press here as outside itself. */}
        <DialogOverlay data-floating-layer="" className={overlayClassName} />
        <DialogPrimitive.Content
          ref={contentRef}
          className={cn(
            bottomSheetClass,
            'flex max-w-md flex-col',
            placement === undefined && 'bottom-0 max-h-[calc(100dvh-16px)]',
            className,
          )}
          style={placement === undefined ? style : { ...style, ...placement }}
          // No description anywhere — silences the Radix warning without inventing prose.
          aria-describedby={undefined}
          onOpenAutoFocus={(event_) => {
            onOpenAutoFocus?.(event_);
            if (event_.defaultPrevented) return;
            event_.preventDefault();
            contentRef.current?.focus();
          }}
          {...contentProps}
        >
          <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export {
  DialogOverlay,
  dialogContentVariants,
  DialogRoot,
  DialogPortal,
  DialogTrigger,
  DialogTitle,
  DialogDescription,
  DialogClose,
  DialogContent,
};
