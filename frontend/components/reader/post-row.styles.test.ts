import {
  hintClass,
  rowCollapseInnerClass,
  rowShellClass,
  verbButtonClass,
  verbRowClass,
} from './post-row.styles';

/** The resting row: nothing selected, nothing open, nothing dimmed. */
const AT_REST = { selected: false, expanded: false, dimmed: false };

describe('rowShellClass', () => {
  it('is transparent, unringed and unwashed at rest', () => {
    const className = rowShellClass(AT_REST);
    expect(className).toContain('border-transparent');
    // The wash is the tell — `border-accent-green/60` alone also appears in the always-on
    // `focus-within:` variant, so it isn't a reliable open/closed signal.
    expect(className).not.toContain('bg-secondary/40');
    expect(className).not.toContain('ring-1');
    expect(className).not.toContain('opacity-70');
  });

  it('wears the green border and wash once the overview is open', () => {
    const className = rowShellClass({ ...AT_REST, expanded: true });
    expect(className).toContain('border-accent-green/60');
    expect(className).toContain('bg-secondary/40');
    expect(className).not.toContain('ring-1');
  });

  it('rings the row the keyboard is pointing at, whether or not it is open', () => {
    expect(rowShellClass({ ...AT_REST, selected: true })).toContain(
      // Inset: the row sits in a box that clips, which would leave an outer ring's corners only.
      'ring-1 ring-inset ring-accent-green/60',
    );
    const both = rowShellClass({ ...AT_REST, selected: true, expanded: true });
    expect(both).toContain('ring-1 ring-inset ring-accent-green/60');
    expect(both).toContain('bg-secondary/40');
  });

  it('dims a failed/refused row', () => {
    const className = rowShellClass({ ...AT_REST, dimmed: true });
    expect(className).toContain('opacity-70');
    expect(className).toContain('hover:opacity-100');
  });

  it('stops dimming a floor-state row the owner has opened or selected', () => {
    expect(rowShellClass({ selected: false, expanded: true, dimmed: true })).not.toContain(
      'opacity-70',
    );
    expect(rowShellClass({ selected: true, expanded: false, dimmed: true })).not.toContain(
      'opacity-70',
    );
  });
});

describe('hintClass', () => {
  // By `touch:`, not by width: a phone in landscape is wide and still has no keyboard.
  it('shows the key everywhere but on touch', () => {
    expect(hintClass.split(' ')).toEqual(expect.arrayContaining(['inline-flex', 'touch:hidden']));
    expect(hintClass).not.toContain('md:');
  });

  it('wears the search box’s hint treatment', () => {
    expect(hintClass).toContain('rounded border border-border bg-background');
    expect(hintClass).toContain('font-mono text-[10px] text-muted-foreground');
  });
});

describe('the verb row on a phone', () => {
  // A 375 px phone leaves the verb row 302 px, and Send to Instapaper · Overview · Archive need
  // 310 px at desktop spacing — so below `md` the row tightens its gap and each verb its padding,
  // and from `md` up both are exactly what every other sm button in the app wears.
  it('tightens the gap below md and restores it from md up', () => {
    expect(verbRowClass.split(' ')).toEqual(expect.arrayContaining(['gap-1.5', 'md:gap-2']));
  });

  it('trims each verb’s padding below md and restores the sm button’s from md up', () => {
    expect(verbButtonClass.split(' ')).toEqual(['px-2.5', 'md:px-3']);
  });
});

describe('rowCollapseInnerClass', () => {
  // Inside a clipping box, an unbroken token would otherwise be cut off with no ellipsis.
  it('lets an unbroken token wrap inside the row', () => {
    expect(rowCollapseInnerClass.split(' ')).toEqual(
      expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']),
    );
  });
});
