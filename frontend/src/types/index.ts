export interface ModifierOption {
  id: string;
  name: string;
  priceDelta: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  selection_type: 'single' | 'multiple';
  required: boolean;
  options: ModifierOption[];
}

export interface MenuItemPhoto {
  id: string;
  menuItemId: string;
  url: string;
  isPrimary: boolean;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  price: number;
  description: string;
  prepTime?: number;
  status: 'AVAILABLE' | 'UNAVAILABLE' | 'SOLD_OUT';
  isChefRecommended: boolean;
  modifierGroups: ModifierGroup[];
  photos?: MenuItemPhoto[];
  category?: Category;
}

export interface Category {
  id: string;
  name: string;
  menuItems: MenuItem[];
}

export interface CartItem extends MenuItem {
  cartItemId: string; // ID tạm để phân biệt trong giỏ (vì 1 món có thể chọn nhiều option khác nhau)
  quantity: number;
  selectedModifiers: { [groupId: string]: ModifierOption[] }; // Lưu option đã chọn
  totalPrice: number; // Giá sau khi cộng modifier
}

export interface Table {
    id: string;
    name: string;
    capacity: number;
    isActive: boolean;
    isOccupied?: boolean;
    /** Admin booking flag */
    isReserved?: boolean;
    /** Live availability from the API */
    status?: TableStatus;
    /** Admin listing only: the open session, if guests are seated */
    openSession?: { id: string; startedAt: string; order?: { id: string; status: string; totalAmount: number } | null } | null;
    qrCodeUrl?: string;
    restaurantId: string;
}

export type TableStatus = 'AVAILABLE' | 'BOOKED' | 'OCCUPIED';

/** Availability for any table object (falls back for older API responses) */
export const tableStatusOf = (t: Pick<Table, 'status' | 'isOccupied' | 'isReserved' | 'isActive'>): TableStatus =>
    t.status ?? (t.isReserved ? 'BOOKED' : t.isOccupied ?? !t.isActive ? 'OCCUPIED' : 'AVAILABLE');