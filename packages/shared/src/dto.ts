import type { Allergen, City, Diet } from './domain.js';

/** What the API returns for GET /api/me/profile. Money leaves the server in rupees. */
export interface ProfileDto {
  userId: string;
  name: string;
  email: string;
  isEvalAccount: boolean;
  /** False until the user has completed onboarding (city + diet chosen). */
  onboarded: boolean;
  city: City | null;
  diet: Diet | null;
  allergens: Allergen[];
  budgetRupees: number | null;
  maxSpiceLevel: number | null;
  preferredCuisines: string[];
  profileVersion: number | null;
}

export interface AddressDto {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  area: string | null;
  city: City;
  pincode: string | null;
  lat: number | null;
  lng: number | null;
  isDefault: boolean;
}
