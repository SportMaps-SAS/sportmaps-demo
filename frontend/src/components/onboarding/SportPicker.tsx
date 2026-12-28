import { useState } from 'react';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem } from '@/components/ui/command';
import { useSportsCatalog } from '@/hooks/useSportsCatalog';
import { cn } from '@/lib/utils';

/**
 * Buscador del deporte principal de una academia, en el tema claro de las
 * pantallas de configuración. Mismo catálogo y mismos textos que el de /register
 * («Buscar Deporte...», «Filtrar por nombre...», «No se encontró el deporte.»).
 * Devuelve el NOMBRE del deporte: es lo que se guarda en schools.sports.
 */
export function SportPicker({ value, onChange, invalid, id }: {
  value: string;
  onChange: (nombre: string) => void;
  invalid?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const { sports } = useSportsCatalog();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn('w-full justify-between font-normal', !value && 'text-muted-foreground', invalid && 'border-destructive')}
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-4 w-4 shrink-0 opacity-50" />
            {value || 'Buscar Deporte...'}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput placeholder="Filtrar por nombre..." />
          <CommandEmpty>No se encontró el deporte.</CommandEmpty>
          <CommandGroup className="max-h-72 overflow-y-auto">
            {sports.map((s) => (
              <CommandItem key={s.id} value={s.nombre} onSelect={() => { onChange(s.nombre); setOpen(false); }}>
                <Check className={cn('mr-2 h-4 w-4', value === s.nombre ? 'opacity-100' : 'opacity-0')} />
                {s.nombre}
              </CommandItem>
            ))}
          </CommandGroup>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
