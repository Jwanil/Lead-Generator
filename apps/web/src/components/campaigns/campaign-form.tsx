'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { NEED_SERVICES, type NeedService } from '@leadgen/core/domain';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from '@leadgen/ui';
import { useTRPC } from '@/lib/trpc/client';
import { TagInput } from './tag-input';

interface LocationRow {
  city: string;
  region: string;
  radiusM: string;
}
const blankLocation = (): LocationRow => ({ city: '', region: '', radiusM: '' });
const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));

export function CampaignForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations('Campaigns');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const templates = useQuery(trpc.campaigns.starterTemplates.queryOptions());
  const [name, setName] = useState('');
  const [country, setCountry] = useState('IN');
  const [industries, setIndustries] = useState<string[]>([]);
  const [placeTypes, setPlaceTypes] = useState<string[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([blankLocation()]);
  const [radius, setRadius] = useState('');
  const [services, setServices] = useState<NeedService[]>([]);
  const [cap, setCap] = useState('');

  const create = useMutation(
    trpc.campaigns.create.mutationOptions({
      onSuccess: async () => {
        await qc.invalidateQueries({ queryKey: trpc.campaigns.list.queryKey() });
        onDone();
      },
    }),
  );

  const applyTemplate = (key: string) => {
    const tpl = templates.data?.find((x) => x.key === key);
    if (!tpl) return;
    setName(tpl.name);
    setCountry(tpl.country);
    setIndustries(tpl.industries);
    setPlaceTypes(tpl.placeTypes);
    setLocations(
      tpl.locations.map((l) => ({
        city: l.city,
        region: l.region ?? '',
        radiusM: l.radiusM ? String(l.radiusM) : '',
      })),
    );
    setServices(tpl.servicesFocus);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    create.mutate({
      name,
      country,
      industries,
      placeTypes,
      locations: locations.map((l) => ({
        city: l.city,
        ...(l.region ? { region: l.region } : {}),
        ...(l.radiusM ? { radiusM: Number(l.radiusM) } : {}),
      })),
      radiusM: numOrNull(radius),
      servicesFocus: services,
      dailySendCap: numOrNull(cap),
    });
  };

  const setLoc = (i: number, patch: Partial<LocationRow>) =>
    setLocations(locations.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('form.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex max-w-3xl flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="cf-template">{t('form.template')}</Label>
            <select
              id="cf-template"
              className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
              defaultValue=""
              onChange={(e) => applyTemplate(e.target.value)}
            >
              <option value="">{t('form.templateNone')}</option>
              {templates.data?.map((x) => (
                <option key={x.key} value={x.key}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cf-name">{t('form.name')}</Label>
            <Input id="cf-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cf-country">{t('form.country')}</Label>
            <select
              id="cf-country"
              className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
            >
              <option value="IN">{t('country.IN')}</option>
              <option value="US">{t('country.US')}</option>
            </select>
          </div>
          <TagInput
            id="cf-industries"
            label={t('form.industries')}
            value={industries}
            onChange={setIndustries}
            max={10}
          />
          <TagInput
            id="cf-place-types"
            label={t('form.placeTypes')}
            value={placeTypes}
            onChange={setPlaceTypes}
            max={10}
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">{t('form.locations')}</legend>
            <p className="text-xs text-slate-600">{t('form.locationsDecision')}</p>
            {locations.map((l, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cf-city-${i}`}>{t('form.city')}</Label>
                  <Input
                    id={`cf-city-${i}`}
                    value={l.city}
                    onChange={(e) => setLoc(i, { city: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cf-region-${i}`}>{t('form.region')}</Label>
                  <Input
                    id={`cf-region-${i}`}
                    value={l.region}
                    onChange={(e) => setLoc(i, { region: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`cf-radius-${i}`}>{t('form.radius')}</Label>
                  <Input
                    id={`cf-radius-${i}`}
                    type="number"
                    value={l.radiusM}
                    onChange={(e) => setLoc(i, { radiusM: e.target.value })}
                  />
                </div>
                {locations.length > 1 ? (
                  <Button
                    variant="ghost"
                    onClick={() => setLocations(locations.filter((_, j) => j !== i))}
                  >
                    {t('form.removeLocation')}
                  </Button>
                ) : null}
              </div>
            ))}
            {locations.length < 10 ? (
              <div>
                <Button
                  variant="outline"
                  onClick={() => setLocations([...locations, blankLocation()])}
                >
                  {t('form.addLocation')}
                </Button>
              </div>
            ) : null}
          </fieldset>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cf-radius">{t('form.campaignRadius')}</Label>
            <Input
              id="cf-radius"
              type="number"
              value={radius}
              onChange={(e) => setRadius(e.target.value)}
            />
          </div>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
            <legend className="text-sm font-medium">{t('form.services')}</legend>
            {NEED_SERVICES.map((s) => (
              <label key={s} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={services.includes(s)}
                  onChange={(e) =>
                    setServices(
                      e.target.checked ? [...services, s] : services.filter((x) => x !== s),
                    )
                  }
                />
                {t(`services.${s}`)}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cf-cap">{t('form.dailySendCap')}</Label>
            <Input id="cf-cap" type="number" value={cap} onChange={(e) => setCap(e.target.value)} />
          </div>
          {create.isError ? (
            <p role="alert" className="text-sm text-red-700">
              {t('form.failed')}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? t('form.saving') : t('form.submit')}
            </Button>
            <Button variant="outline" onClick={onDone}>
              {t('form.cancel')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
