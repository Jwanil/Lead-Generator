import { audit, input } from './base';

export const usPlumber = (over = {}) =>
  input({
    country: 'US',
    category: 'Plumber in Austin',
    placeTypes: ['plumber'],
    audit: audit({
      widgets: {
        booking: false,
        scheduling: false,
        quoteForm: false,
        chat: false,
        ecommerce: true,
        whatsapp: false,
      },
    }),
    ...over,
  });
export const usHvac = (over = {}) =>
  input({
    country: 'US',
    category: 'HVAC contractor in Phoenix',
    placeTypes: ['general_contractor'],
    ...over,
  });
export const usBoutique = (over = {}) =>
  input({ country: 'US', category: 'Boutique in Dallas', placeTypes: ['clothing_store'], ...over });
