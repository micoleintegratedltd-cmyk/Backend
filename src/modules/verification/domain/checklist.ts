import type { FieldCheck, SubjectType } from './case.js';

// "compare" items are checked against what the applicant told us; "presence" items are just seen or not.
type CheckKind = 'compare' | 'presence';

export interface ChecklistItem {
  item: string;
  label: string;
  hint: string;
  kind: CheckKind;
}

export const RESULTS_FOR: Record<CheckKind, FieldCheck['result'][]> = {
  compare: ['match', 'different', 'missing'],
  presence: ['seen', 'not_seen'],
};

const compare = (item: string, label: string, hint: string): ChecklistItem => ({
  item,
  label,
  hint,
  kind: 'compare',
});
const presence = (item: string, label: string, hint: string): ChecklistItem => ({
  item,
  label,
  hint,
  kind: 'presence',
});

const ADDRESS = compare(
  'address',
  'Address',
  'Stand at the entrance and compare the street, number and landmark with the address on the case.',
);
const OWNER_ID = compare(
  'owner_id',
  'Owner ID',
  'Ask to see the ID they applied with. Check the photo and that the number ends with the ID ending shown.',
);
const OWNER_PRESENT = presence(
  'owner_present',
  'Owner or manager present',
  'Someone who can speak for the business should meet you. Note their name and role.',
);

const BUSINESS: ChecklistItem[] = [
  compare(
    'business_name',
    'Business name on signboard',
    'Look for a signboard, door sticker or letterhead and compare the name with the case.',
  ),
  ADDRESS,
  OWNER_PRESENT,
  OWNER_ID,
  compare(
    'cac_certificate',
    'CAC certificate',
    'Ask for the certificate and compare its number with the CAC number on the case. Not needed if none was given.',
  ),
  presence('workspace', 'Office or workspace in use', 'Is it a working place, with signs of recent work?'),
  presence(
    'tools',
    'Tools and equipment',
    'Look for the tools needed for the services listed. Photograph them for evidence.',
  ),
];

const CHECKLISTS: Record<SubjectType, ChecklistItem[]> = {
  sole_business: BUSINESS,
  agency: [
    ...BUSINESS,
    presence('staff', 'Staff on site', 'Agencies send staff to jobs. Note how many staff you met.'),
  ],
  vendor: [
    compare('store_name', 'Store name on signboard', 'Compare the store sign with the name on the case.'),
    ADDRESS,
    OWNER_PRESENT,
    OWNER_ID,
    presence(
      'stock',
      'Stock on hand',
      'Look for the kinds of products the store lists. Photograph the shelves.',
    ),
  ],
  artisan: [
    OWNER_ID,
    ADDRESS,
    presence(
      'tools',
      'Tools of the trade',
      'Ask them to show the tools they use. Photograph them for evidence.',
    ),
    presence('past_work', 'Past work', 'Ask for photos or a nearby job you can see.'),
  ],
  agency_staff: [OWNER_ID, ADDRESS],
};

export const checklistFor = (subjectType: SubjectType): ChecklistItem[] => CHECKLISTS[subjectType];

// The checklist with what the officer has recorded so far against each item.
export const checklistView = (subjectType: SubjectType, checks: FieldCheck[]) => {
  const saved = new Map(checks.map((check) => [check.item, check]));
  return checklistFor(subjectType).map((entry) => ({
    item: entry.item,
    label: entry.label,
    hint: entry.hint,
    results: RESULTS_FOR[entry.kind],
    result: saved.get(entry.item)?.result ?? null,
    note: saved.get(entry.item)?.note ?? null,
  }));
};

// Checks that aren't on the case's checklist, or have a result that doesn't fit the item.
export function checksOffList(subjectType: SubjectType, checks: FieldCheck[]): string[] {
  const items = new Map(checklistFor(subjectType).map((entry) => [entry.item, entry]));
  return checks
    .filter((check) => {
      const entry = items.get(check.item);
      return !entry || !RESULTS_FOR[entry.kind].includes(check.result);
    })
    .map((check) => check.item);
}
