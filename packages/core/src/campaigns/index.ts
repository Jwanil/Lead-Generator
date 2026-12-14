import type { NeedService } from '../domain';
import type { CampaignLocation } from '../geo';

export interface StarterCampaign {
  key: string;
  name: string;
  country: 'IN' | 'US';
  industries: string[];
  placeTypes: string[];
  locations: CampaignLocation[];
  servicesFocus: NeedService[];
}

const loc = (city: string, region: string): CampaignLocation => ({ city, region });

export const STARTER_CAMPAIGNS: readonly StarterCampaign[] = [
  {
    key: 'in-clinics-ahmedabad-mumbai',
    name: 'IN clinics: Ahmedabad and Mumbai',
    country: 'IN',
    industries: ['dental clinics', 'skin clinics'],
    placeTypes: ['dentist', 'doctor'],
    locations: [loc('Ahmedabad', 'Gujarat'), loc('Mumbai', 'Maharashtra')],
    servicesFocus: ['website', 'booking', 'seo_local'],
  },
  {
    key: 'in-clinics-bengaluru-pune',
    name: 'IN clinics: Bengaluru and Pune',
    country: 'IN',
    industries: ['physiotherapy clinics', 'diagnostic centres'],
    placeTypes: ['physiotherapist', 'doctor'],
    locations: [loc('Bengaluru', 'Karnataka'), loc('Pune', 'Maharashtra')],
    servicesFocus: ['booking', 'ai_assistant', 'seo_local'],
  },
  {
    key: 'in-coaching-ahmedabad-pune',
    name: 'IN coaching institutes: Ahmedabad and Pune',
    country: 'IN',
    industries: ['coaching institutes', 'tuition classes'],
    placeTypes: ['school', 'university'],
    locations: [loc('Ahmedabad', 'Gujarat'), loc('Pune', 'Maharashtra')],
    servicesFocus: ['website', 'automation', 'custom_software'],
  },
  {
    key: 'in-coaching-mumbai-bengaluru',
    name: 'IN coaching institutes: Mumbai and Bengaluru',
    country: 'IN',
    industries: ['coaching institutes', 'IIT JEE coaching'],
    placeTypes: ['school'],
    locations: [loc('Mumbai', 'Maharashtra'), loc('Bengaluru', 'Karnataka')],
    servicesFocus: ['website_redesign', 'automation', 'ai_assistant'],
  },
  {
    key: 'in-realestate-ahmedabad-mumbai',
    name: 'IN real estate agents: Ahmedabad and Mumbai',
    country: 'IN',
    industries: ['real estate agents', 'property dealers'],
    placeTypes: ['real_estate_agency'],
    locations: [loc('Ahmedabad', 'Gujarat'), loc('Mumbai', 'Maharashtra')],
    servicesFocus: ['website', 'automation', 'ai_assistant'],
  },
  {
    key: 'in-realestate-bengaluru-pune',
    name: 'IN real estate agents: Bengaluru and Pune',
    country: 'IN',
    industries: ['real estate agents', 'property consultants'],
    placeTypes: ['real_estate_agency'],
    locations: [loc('Bengaluru', 'Karnataka'), loc('Pune', 'Maharashtra')],
    servicesFocus: ['website_redesign', 'agentic_workflow', 'seo_local'],
  },
  {
    key: 'in-restaurants-ahmedabad-mumbai',
    name: 'IN restaurants: Ahmedabad and Mumbai',
    country: 'IN',
    industries: ['restaurants', 'cafes'],
    placeTypes: ['restaurant', 'cafe'],
    locations: [loc('Ahmedabad', 'Gujarat'), loc('Mumbai', 'Maharashtra')],
    servicesFocus: ['website', 'ecommerce', 'booking'],
  },
  {
    key: 'in-manufacturers-ahmedabad-pune',
    name: 'IN manufacturers and exporters: Ahmedabad and Pune',
    country: 'IN',
    industries: ['manufacturers', 'exporters'],
    placeTypes: ['manufacturer', 'establishment'],
    locations: [loc('Ahmedabad', 'Gujarat'), loc('Pune', 'Maharashtra')],
    servicesFocus: ['website_redesign', 'custom_software', 'automation'],
  },
  {
    key: 'in-manufacturers-mumbai-bengaluru',
    name: 'IN manufacturers and exporters: Mumbai and Bengaluru',
    country: 'IN',
    industries: ['exporters', 'industrial manufacturers'],
    placeTypes: ['manufacturer', 'establishment'],
    locations: [loc('Mumbai', 'Maharashtra'), loc('Bengaluru', 'Karnataka')],
    servicesFocus: ['website', 'agentic_workflow', 'custom_software'],
  },
  {
    key: 'us-dentists-austin-dallas',
    name: 'US dentists: Austin and Dallas',
    country: 'US',
    industries: ['dentists', 'dental clinics'],
    placeTypes: ['dentist'],
    locations: [loc('Austin', 'TX'), loc('Dallas', 'TX')],
    servicesFocus: ['website_redesign', 'booking', 'seo_local'],
  },
  {
    key: 'us-hvac-phoenix-atlanta',
    name: 'US HVAC: Phoenix and Atlanta',
    country: 'US',
    industries: ['HVAC contractors', 'air conditioning repair'],
    placeTypes: ['hvac_contractor'],
    locations: [loc('Phoenix', 'AZ'), loc('Atlanta', 'GA')],
    servicesFocus: ['website', 'booking', 'automation'],
  },
  {
    key: 'us-lawfirms-austin-atlanta',
    name: 'US law firms: Austin and Atlanta',
    country: 'US',
    industries: ['law firms', 'personal injury lawyers'],
    placeTypes: ['lawyer'],
    locations: [loc('Austin', 'TX'), loc('Atlanta', 'GA')],
    servicesFocus: ['website_redesign', 'ai_assistant', 'seo_local'],
  },
  {
    key: 'us-salons-dallas-phoenix',
    name: 'US salons: Dallas and Phoenix',
    country: 'US',
    industries: ['hair salons', 'beauty salons'],
    placeTypes: ['hair_care', 'beauty_salon'],
    locations: [loc('Dallas', 'TX'), loc('Phoenix', 'AZ')],
    servicesFocus: ['booking', 'ecommerce', 'seo_local'],
  },
  {
    key: 'us-realestate-austin-phoenix',
    name: 'US real estate: Austin and Phoenix',
    country: 'US',
    industries: ['real estate agents', 'real estate brokers'],
    placeTypes: ['real_estate_agency'],
    locations: [loc('Austin', 'TX'), loc('Phoenix', 'AZ')],
    servicesFocus: ['website', 'automation', 'agentic_workflow'],
  },
];

export function textQueries(c: {
  industries: string[];
  locations: CampaignLocation[];
}): { query: string; location: CampaignLocation }[] {
  const out: { query: string; location: CampaignLocation }[] = [];
  for (const location of c.locations) {
    for (const industry of c.industries) {
      const place = location.region ? `${location.city}, ${location.region}` : location.city;
      out.push({ query: `${industry} in ${place}`, location });
    }
  }
  return out;
}
