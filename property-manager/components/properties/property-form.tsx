"use client";

import { trackCalendar } from "@/lib/client/calendar-events";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { api, formValues } from "@/lib/client/api";
import { useMutation } from "@/lib/client/use-mutation";
import type { PropertyDTO } from "@/lib/services/serializers";

export function PropertyFormDialog({ property, trigger, canConnect }: { canConnect?: boolean; property?: PropertyDTO; trigger: React.ReactNode }) {
  const router = useRouter();
  const [created, setCreated] = useState<PropertyDTO | null>(null);
  const [open, setOpen] = useState(false);
  const { run, pending, fieldErrors: err } = useMutation();
  const editing = Boolean(property);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    await run(
      () =>
        api<PropertyDTO>(editing ? `/api/properties/${property!.id}` : "/api/properties", {
          method: editing ? "PATCH" : "POST",
          body: v,
        }),
      {
        refresh: editing || !canConnect,
        success: editing ? "Το ακίνητο ενημερώθηκε" : canConnect ? undefined : "Το ακίνητο δημιουργήθηκε",
        onSuccess: (saved) => {
          setOpen(false);
          if (!editing && canConnect) setCreated(saved);
        },
      },
    );
  }

  if (created) {
    const close = () => {
      setCreated(null);
      router.refresh();
    };
    return (
      <Dialog open onOpenChange={(visible) => { if (!visible) close(); }}>
        <DialogContent title="Το κατάλυμά σας δημιουργήθηκε!" description={created.name}>
          <p className="text-sm">Συνδέστε Airbnb ή Booking.com για αυτόματη ενημέρωση κρατήσεων. Δεν χρειάζεται να ανεβάσετε αρχείο ή να δώσετε κωδικούς.</p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => { trackCalendar("later"); close(); }}>Αργότερα</Button>
            <Button onClick={() => {
              setCreated(null);
              router.push(`/properties/${created.id}#calendars`);
            }}>Σύνδεση ημερολογίου</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={editing ? "Επεξεργασία ακινήτου" : "Νέο ακίνητο"} description="Βασικά στοιχεία που χρησιμοποιούνται σε κρατήσεις, εργασίες και αναφορές." wide>
        <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-6">
          <Field label="Όνομα" htmlFor="name" error={err.name} className="sm:col-span-4">
            <Input id="name" name="name" required defaultValue={property?.name} aria-invalid={!!err.name} placeholder="Villa Elia" />
          </Field>
          <Field label="Κατάσταση" htmlFor="status" className="sm:col-span-2">
            <Select id="status" name="status" defaultValue={property?.status ?? "ACTIVE"}>
              <option value="ACTIVE">Ενεργό</option>
              <option value="INACTIVE">Ανενεργό</option>
            </Select>
          </Field>
          <Field label="Διεύθυνση" htmlFor="address" error={err.address} className="sm:col-span-6">
            <Input id="address" name="address" defaultValue={property?.address ?? ""} />
          </Field>
          <Field label="Πόλη / περιοχή" htmlFor="city" error={err.city} className="sm:col-span-3">
            <Input id="city" name="city" required defaultValue={property?.city} aria-invalid={!!err.city} placeholder="Χανιά, Κρήτη" />
          </Field>
          <Field label="Χώρα" htmlFor="country" error={err.country} className="sm:col-span-3">
            <Input id="country" name="country" required defaultValue={property?.country ?? "Ελλάδα"} aria-invalid={!!err.country} />
          </Field>
          <Field label="Υπνοδωμάτια" htmlFor="bedrooms" error={err.bedrooms} className="sm:col-span-2">
            <Input id="bedrooms" name="bedrooms" type="number" min={0} defaultValue={property?.bedrooms ?? 1} />
          </Field>
          <Field label="Μπάνια" htmlFor="bathrooms" error={err.bathrooms} className="sm:col-span-2">
            <Input id="bathrooms" name="bathrooms" type="number" min={0} defaultValue={property?.bathrooms ?? 1} />
          </Field>
          <Field label="Μέγιστα άτομα" htmlFor="maxGuests" error={err.maxGuests} className="sm:col-span-2">
            <Input id="maxGuests" name="maxGuests" type="number" min={1} defaultValue={property?.maxGuests ?? 2} />
          </Field>
          <Field label="Βασική τιμή / νύχτα" htmlFor="basePrice" error={err.basePrice} className="sm:col-span-4">
            <Input id="basePrice" name="basePrice" type="number" min={0} step="0.01" required defaultValue={property?.basePrice ?? ""} aria-invalid={!!err.basePrice} />
          </Field>
          <Field label="Νόμισμα" htmlFor="currency" error={err.currency} className="sm:col-span-2">
            <Input id="currency" name="currency" maxLength={3} defaultValue={property?.currency ?? "EUR"} />
          </Field>
          <Field label="ΑΜΑ" htmlFor="ama" error={err.ama} hint="Αριθμός Μητρώου Ακινήτου (ΑΑΔΕ)" className="sm:col-span-2">
            <Input id="ama" name="ama" inputMode="numeric" defaultValue={property?.ama ?? ""} aria-invalid={!!err.ama} placeholder="00000000000" />
          </Field>
          <Field label="Τύπος" htmlFor="kind" hint="Επηρεάζει το ΤΑΚΚ" className="sm:col-span-2">
            <Select id="kind" name="kind" defaultValue={property?.kind ?? "APARTMENT"}>
              <option value="APARTMENT">Διαμέρισμα / δωμάτιο</option>
              <option value="DETACHED_HOUSE">Μονοκατοικία</option>
            </Select>
          </Field>
          <Field label="Δωμάτια προς ενοικίαση" htmlFor="rentalUnits" error={err.rentalUnits} hint="Συνήθως 1. Μόνο αν πολλά δωμάτια νοικιάζονται χωριστά με αυτόν τον έναν αριθμό μητρώου. Δωμάτιο με δικό του ΑΜΑ: χωριστό κατάλυμα." className="sm:col-span-2">
            <Input id="rentalUnits" name="rentalUnits" type="number" min={1} max={200} defaultValue={property?.rentalUnits ?? 1} aria-invalid={!!err.rentalUnits} />
          </Field>
          <Field label="Εμβαδόν (m²)" htmlFor="areaSqm" error={err.areaSqm} className="sm:col-span-2">
            <Input id="areaSqm" name="areaSqm" type="number" min={5} defaultValue={property?.areaSqm ?? ""} />
          </Field>
          <Field label="Περιγραφή" htmlFor="description" error={err.description} className="sm:col-span-6" hint="Εμφανίζεται και στη σελίδα απευθείας κρατήσεων">
            <Textarea id="description" name="description" defaultValue={property?.description ?? ""} />
          </Field>
          <Field label="Check-in από" htmlFor="checkInTime" error={err.checkInTime} className="sm:col-span-3">
            <Input id="checkInTime" name="checkInTime" type="time" defaultValue={property?.checkInTime ?? "15:00"} />
          </Field>
          <Field label="Check-out έως" htmlFor="checkOutTime" error={err.checkOutTime} className="sm:col-span-3">
            <Input id="checkOutTime" name="checkOutTime" type="time" defaultValue={property?.checkOutTime ?? "11:00"} />
          </Field>
          <Field label="Κανόνες του σπιτιού" htmlFor="houseRules" error={err.houseRules} className="sm:col-span-6" hint="Τους αποδέχεται ο επισκέπτης στο online check-in και εμφανίζονται στον οδηγό">
            <Textarea id="houseRules" name="houseRules" defaultValue={property?.houseRules ?? ""} placeholder="π.χ. Όχι κάπνισμα μέσα στο σπίτι · Ησυχία 23:00–08:00 · Όχι πάρτι" />
          </Field>
          <DialogFooter className="sm:col-span-6">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Ακύρωση
            </Button>
            <Button type="submit" loading={pending}>
              {editing ? "Αποθήκευση" : "Δημιουργία ακινήτου"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
