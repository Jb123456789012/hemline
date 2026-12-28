"""Database rows to API shapes."""
from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy.orm import Session, object_session

from . import shown
from .fit import body_of, fit_of, is_left_out
from .models import ClothingItem, Outfit, Person, UserAvatar
from .schemas import AvatarOut, ItemOut, OutfitOut


def storage_url(path: str) -> str:
    return f"/storage/{path}"


def item_out(item: ClothingItem) -> ItemOut:
    session = object_session(item)
    body = body_of(session.get(Person, item.person_id) if session else None)
    fit = fit_of(item, body)
    shown.prepare(item)
    return ItemOut.model_validate(
        {
            "id": item.id,
            "category": item.category,
            "subCategory": item.sub_category,
            "primaryColor": item.primary_color,
            "secondaryColors": item.secondary_colors,
            "brand": item.brand,
            "size": item.size,
            "printText": item.print_text,
            "printAbout": item.print_about,
            "printRead": item.print_read,
            "season": item.season,
            "warmthScore": item.warmth_score,
            "formality": item.formality,
            "notes": item.notes,
            "price": item.price,
            "material": item.material,
            "isGift": item.is_gift,
            "giftFrom": item.gift_from,
            "worth": item.worth,
            "estimateLow": item.estimate_low,
            "estimateHigh": item.estimate_high,
            "estimateCurrency": item.estimate_currency,
            "flaws": item.flaws,
            "condition": item.condition,
            "checkedOn": item.checked_on,
            "leaving": item.leaving,
            "asking": item.asking,
            "goneOn": item.gone_on,
            "soldFor": item.sold_for,
            "imageUrl": storage_url(item.image_path),
            "cutoutUrl": storage_url(item.picture_path),
            "thumbUrl": storage_url(item.picture_path.removesuffix(".png") + "_thumb.webp"),
            "evenUrl": shown.url(item, "even"),
            "hungUrl": shown.url(item, "hung"),
            "backUrl": storage_url(item.back_cutout_path or item.back_image_path) if item.back_image_path else "",
            "backReady": bool(item.back_cutout_path),
            "hasFlat": bool(item.flat_path),
            "flatIsDrawing": item.flat_is_drawing,
            "flattenFailed": item.flatten_state == "failed",
            "showFlat": bool(item.flat_path) and item.show_flat,
            "inWash": item.in_wash,
            "fit": fit.verdict,
            "fitWhy": fit.why,
            "fitSays": item.fit_says,
            "leftOut": is_left_out(fit.verdict, body),
            "isBasic": item.is_basic,
            "idleSince": item.idle_since,
            "keptOn": item.kept_on,
            "wearCount": item.wear_count,
            "lastWornAt": item.last_worn_at,
            "createdAt": item.created_at,
        }
    )


def avatar_out(avatar: UserAvatar) -> AvatarOut:
    return AvatarOut(
        id=avatar.id,
        label=avatar.label,
        image_url=storage_url(avatar.image_path),
        is_default=avatar.is_default,
        created_at=avatar.created_at,
    )


def outfits_out(session: Session, outfits: Sequence[Outfit], with_gone: bool = False) -> list[OutfitOut]:
    """`with_gone` keeps clothes that have been sold or given away, for looking back."""
    wanted = {item_id for outfit in outfits for item_id in outfit.item_ids}
    rows = session.query(ClothingItem).filter(ClothingItem.id.in_(wanted)).all() if wanted else []
    rows = [row for row in rows if with_gone or not row.gone_on]
    items = {row.id: item_out(row) for row in rows}
    return [
        OutfitOut(
            id=o.id,
            name=o.name,
            occasion=o.occasion,
            mood=o.mood,
            weather_snapshot=o.weather_snapshot,
            stylist_reasoning=o.stylist_reasoning,
            item_ids=o.item_ids,
            items=[items[i] for i in o.item_ids if i in items],  # deleted items drop out
            try_on_render_url=storage_url(o.try_on_render_path) if o.try_on_render_path else None,
            is_favorite=o.is_favorite,
            kind=o.kind,
            ai_provider=o.ai_provider,
            ai_model=o.ai_model,
            created_at=o.created_at,
        )
        for o in outfits
    ]
