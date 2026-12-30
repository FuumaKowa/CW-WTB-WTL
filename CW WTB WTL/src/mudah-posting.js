import { createHash } from 'node:crypto';
import { phoneOf } from './domain.js';

export const mudahPostingOptions = {
  types: {
    House: ['Bungalow House', 'Link Bungalow', 'Zero-Lot Bungalow', 'Semi-Detached House', 'Cluster House', 'Terraced House',
      '1-storey Terraced House', '1.5-storey Terraced House', '2-storey Terraced House', '2.5-storey Terraced House',
      '3-storey Terraced House', '3.5-storey Terraced House', 'Townhouse', 'Twin Villas', 'Twin Courtyard Villa', 'Others'],
    'Apartment / Condominium': ['Apartment', 'Condominium', 'Flat', 'Service Residence', 'Others'],
    'Commercial Property': ['Office space', 'Retail space', 'Shop lot', 'Warehouse / Factory', 'Hotel / Resort', 'Sofo', 'Soho', 'Sovo', 'Others'],
    Land: ['Residential', 'Industrial', 'Agricultural', 'Commercial', 'Mixed Development', 'Others']
  },
  regions: ['Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Melaka', 'Negeri Sembilan', 'Pahang',
    'Penang', 'Perak', 'Perlis', 'Putrajaya', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu'],
  sizeUnits: ['sqft', 'acres', 'sqm', 'hectares'],
  tenureTypes: ['Freehold', 'Leasehold'],
  landTitles: ['Bumi Lot', 'Non Bumi Lot', 'Malay Reserved'],
  landGrants: ['Yes', 'No'],
  guruCategories: ['Residential', 'Commercial'],
  guruTypes: {
    Residential: ['Apartment', 'Condominium', 'Flat', 'Service Residence', 'Terrace House', 'Semi-Detached House', 'Bungalow'],
    Commercial: ['Shop', 'Shop / Office', 'Office', 'Retail Space', 'Factory', 'Warehouse', 'Agricultural Land',
      'Commercial Land', 'Residential Land', 'Industrial Land']
  },
  titleTypes: ['Individual', 'Strata', 'Master'],
  furnishing: ['Unfurnished', 'Partially furnished', 'Fully furnished'],
  condition: ['Bare', 'Partially fitted', 'Fully fitted'],
  unitPositions: ['Intermediate', 'Corner Lot', 'End Lot', 'Duplex', 'Studio', 'Penthouse', 'Ground Floor Unit', 'Prefer not to say'],
  electricityPhases: ['1 Phase', '3 Phase', 'Prefer not to say']
};

const key = id => 'stage2-mudah-posting:' + id;
const version = raw => createHash('sha256').update(raw).digest('hex');

export function mudahPostingStatus(store, id) {
  const raw = store.get('SELECT value FROM settings WHERE key = ?', key(id))?.value ?? 'null';
  return { draft: JSON.parse(raw), version: version(raw) };
}

export function saveMudahPosting(store, item, input, photos, operator) {
  const text = (field, max) => {
    const value = input[field] ?? '';
    if (typeof value !== 'string' || value.length > max) throw Error('Check the value for ' + field + '.');
    return value.trim();
  };
  const choice = (field, values) => {
    const value = text(field, 90);
    if (value && !values.includes(value)) throw Error('Select a valid option for ' + field + '.');
    return value;
  };
  const number = (field, min, integer = false) => {
    const value = text(field, 24);
    if (!value) return '';
    if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value)) || Number(value) < min ||
        (integer && !Number.isSafeInteger(Number(value)))) throw Error('Enter a valid amount for ' + field + '.');
    return value;
  };
  const { types, regions, sizeUnits, tenureTypes, landTitles, landGrants } = mudahPostingOptions;
  const category = choice('category', Object.keys(types));
  const guruCategory = choice('guruCategory', mudahPostingOptions.guruCategories);
  const transaction = choice('transaction', ['WTS', 'WTL']);
  if (item.review.transaction && transaction && item.review.transaction !== transaction)
    throw Error('Use the transaction recorded in Property Details.');
  const saved = {
    category, type: choice('type', Object.hasOwn(types, category) ? types[category] : []), transaction,
    region: choice('region', regions), subarea: text('subarea', 150), size: number('size', .01),
    unit: choice('unit', sizeUnits), tenure: choice('tenure', tenureTypes), landTitle: choice('landTitle', landTitles),
    landGrant: category === 'Land' ? choice('landGrant', landGrants) : '',
    bedrooms: ['House', 'Apartment / Condominium'].includes(category) ? number('bedrooms', 0, true) : '',
    bathrooms: category === 'Land' ? '' : number('bathrooms', 0, true),
    price: number('price', .01), deposit: transaction === 'WTL' ? number('deposit', 0) : '',
    title: text('title', 180), description: text('description', 8000), agentPhone: text('agentPhone', 32),
    cover: text('cover', 160),
    propertyName: text('propertyName', 180), street: text('street', 180), township: text('township', 120),
    postcode: text('postcode', 5), additionalLand: category === 'Land' ? '' : number('additionalLand', .01),
    additionalLandUnit: category === 'Land' ? '' : choice('additionalLandUnit', sizeUnits),
    furnishing: choice('furnishing', mudahPostingOptions.furnishing),
    remainingTenure: number('remainingTenure', 0, true),
    features: text('features', 2000),
    guruCategory, guruType: text('guruType', 100),
    availabilityDate: text('availabilityDate', 10), titleType: choice('titleType', mudahPostingOptions.titleTypes),
    completionYear: number('completionYear', 1800, true),
    width: number('width', .01), length: number('length', .01),
    block: text('block', 40), floor: text('floor', 40), unitNumber: text('unitNumber', 40),
    hideUnit: choice('hideUnit', ['yes', 'no']),
    unitPosition: choice('unitPosition', mudahPostingOptions.unitPositions),
    parking: number('parking', 0, true), condition: choice('condition', mudahPostingOptions.condition),
    electricityPhase: choice('electricityPhase', mudahPostingOptions.electricityPhases),
    electricitySupply: number('electricitySupply', .01),
    cargoLifts: number('cargoLifts', 0, true), passengerLifts: number('passengerLifts', 0, true),
    liftCapacity: number('liftCapacity', .01),
    priceType: text('priceType', 80), maintenanceFee: number('maintenanceFee', 0),
    floorPlan: text('floorPlan', 2000), walkthrough: text('walkthrough', 2000), virtualTour: text('virtualTour', 2000)
  };
  if (saved.postcode && !/^\d{5}$/.test(saved.postcode)) throw Error('Enter a five-digit postcode.');
  if (saved.completionYear && Number(saved.completionYear) > 2200) throw Error('Enter a valid completion year.');
  if (saved.availabilityDate) {
    const date = new Date(saved.availabilityDate + 'T00:00:00.000Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(saved.availabilityDate) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== saved.availabilityDate) throw Error('Enter a valid availability date.');
  }
  for (const url of [saved.floorPlan, saved.walkthrough, saved.virtualTour]) {
    if (!url) continue;
    const parsed = URL.parse(url);
    if (parsed?.protocol !== 'https:' || parsed.username || parsed.password) throw Error('Enter HTTPS media links.');
  }
  if (saved.agentPhone && !phoneOf(saved.agentPhone))
    throw Error('Enter the agent phone number using digits and a country code if applicable.');
  if (saved.cover && !photos.some(photo => photo.originalId === saved.cover))
    throw Error('Select a photo from the current Stage 2 gallery.');
  return store.transaction(() => {
    const previous = mudahPostingStatus(store, item.id);
    if (input.version !== previous.version) throw Error('The posting details have changed. Reopen the profile before saving.');
    if (store.view(item.id).reviewVersion !== input.reviewVersion)
      throw Error('The property details have changed. Reopen the profile before saving.');
    const raw = JSON.stringify(saved);
    if (raw !== JSON.stringify(previous.draft)) {
      store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', key(item.id), raw);
      store.audit(item.id, operator, 'save-stage2-mudah-posting', {
        category, transaction, fields: Object.keys(saved).filter(field => saved[field] !== '')
      });
    }
    return { draft: saved, version: version(raw) };
  });
}
