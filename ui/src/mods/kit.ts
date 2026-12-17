import type { ModKit } from '@seti/mod-api'
import { errorText } from '@/api'
import { ChangingText } from '@/components/ChangingText'
import { Hint } from '@/components/Hint'
import { InfoMark } from '@/components/InfoMark'
import { InlineEdit } from '@/components/InlineEdit'
import { Markdown } from '@/components/Markdown'
import { NewsDot } from '@/components/NewsDot'
import { ToggleButton } from '@/components/ToggleButton'
import { FindableTextarea, PlainTextarea } from '@/components/find/FindableTextarea'
import { KitFloatingWindow } from '@/components/floating-window/kit-window'
import { kitWindowPlace } from '@/components/floating-window/window-place'
import { ListRow, RowNote } from '@/components/list-row/ListRow'
import { StatusBadge } from '@/components/list-row/StatusBadge'
import { ServiceIcon } from '@/components/service-icon/ServiceIcon'
import { SetiUpgrade } from '@/components/seti-upgrade/SetiUpgrade'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { copyText } from '@/lib/copy'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { Section } from '@/panels/capabilities/Section'
import { ViewerActionsSlot } from '@/panels/files/ViewerActionsSlot'
import { fetchRaw } from '@/panels/files/files-api'
import { AgentText } from '@/panels/tasks/Transcript'
import { Line } from '@/panels/tasks/TranscriptLines'
import { Tag } from '@/panels/tasks/pr-badges'
import { KitCopyButton } from './KitCopyButton'
import { KitDialog } from './KitDialog'
import { KitPage } from './KitPage'
import { useKitConfirm } from './kit-confirm'

/** The controls bundled mods draw their views with, so they match the rest of Seti. */
export const MOD_KIT: ModKit = {
  Button,
  Input,
  Textarea: FindableTextarea,
  PlainTextarea,
  Hint,
  ToggleButton,
  CopyButton: KitCopyButton,
  InlineEdit,
  Markdown,
  Tag,
  AgentText,
  Line,
  NewsDot,
  fail: (title, description) => {
    toast.error(title, { description })
  },
  succeed: (title) => {
    toast.success(title)
  },
  copy: copyText,
  ViewerActions: ViewerActionsSlot,
  InfoMark,
  ServiceIcon,
  ChangingText,
  Popover: { Root: Popover, Trigger: PopoverTrigger, Content: PopoverContent },
  Section,
  ListRow,
  RowNote,
  StatusBadge,
  Switch,
  useConfirm: useKitConfirm,
  fetchRaw,
  errorText,
  cn,
  Dialog: KitDialog,
  StatusItem: StatusBarItem,
  StatusHint: ItemHint,
  DropdownMenu: {
    Root: DropdownMenu,
    Trigger: DropdownMenuTrigger,
    Content: DropdownMenuContent,
    Item: DropdownMenuItem,
    Separator: DropdownMenuSeparator,
    RadioGroup: DropdownMenuRadioGroup,
    RadioItem: DropdownMenuRadioItem,
  },
  Command: { Root: Command, Input: CommandInput, List: CommandList, Item: CommandItem, Empty: CommandEmpty },
  windowPlace: kitWindowPlace,
  FloatingWindow: KitFloatingWindow,
  toast: (message, options) => {
    toast(message, options)
  },
  Page: KitPage,
  SetiUpgrade,
}
