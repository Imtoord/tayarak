# Shop types, home categories and menu sections («الأقسام والأنواع»)

One portal page, `/categories`, for the three kinds of category (owner, 1 January 2027):

| Part | What it is | Who sees it |
| --- | --- | --- |
| أنواع المحلات | What a shop is («خضار وفاكهة», «جزارة»), beside the five fixed types | «إضافة محل» in the portal; the customer's home («محلات تانية») and the chips of the shop list |
| فئات الرئيسية | A name that gathers the same section from every shop of a region (`ProductCategory`, [DISCOVERY_AND_ADDRESSES.md](../DISCOVERY_AND_ADDRESSES.md)) | The customer's home («تسوّق حسب القسم») |
| أقسام المنيو | The sections of one shop's menu (`Product.section`) | The shop's own page |

## Shop types

- `ShopKind` holds the added types. They belong to every region, so only a SUPER_ADMIN adds, edits and removes them; an ADMIN gives
  one to a shop they manage.
- A shop of an added type keeps `Vendor.category = OTHER` and points to the type with `kindId`; the check `Vendor_kind_of_other`
  holds it. So no rule about shops changes, and an installed app that does not know the types shows the shop under «متنوع» as before.
- The names of the fixed types are refused («صيدلية» would be a pharmacy without a pharmacy's rules).
- A customer sees a type only when a shop of it in their region has something to order.
- Removing a type keeps who, when and why. Its shops stay open and go back to «محل تاني»; the audit log lists them.

## Menu sections

A section is a word on each product, so an empty section does not exist: a new one is made with its products. Renaming changes every
product of the section at once; the name of another section joins the two. A home category that gathers the old word gets the new
one as well, unless another category already has it. Products keep their approval. Only staff use this: a merchant's own change of a
section goes through the product form and waits for review.

## Rollback

`ALTER TABLE "Vendor" DROP COLUMN "kindId"; DROP TABLE "ShopKind";` Shops go on as «محل تاني».
