import { audit, input } from './base';

export const inClinic = (over = {}) =>
  input({
    country: 'IN',
    category: 'Dental clinic in Ahmedabad',
    placeTypes: ['dentist'],
    websiteKind: 'none',
    websiteUrl: null,
    audit: null,
    ...over,
  });
export const inRestaurant = (over = {}) =>
  input({
    country: 'IN',
    category: 'Restaurant in Pune',
    placeTypes: ['restaurant'],
    audit: audit({
      catalogue: false,
      widgets: {
        booking: true,
        scheduling: false,
        quoteForm: true,
        chat: false,
        ecommerce: true,
        whatsapp: true,
      },
      contact: { emails: [], contactFormUrl: null, phoneOnly: false, whatsappOnly: true },
    }),
    ...over,
  });
export const inExporter = (over = {}) =>
  input({ country: 'IN', category: 'Exporter in Mumbai', placeTypes: [], ...over });
