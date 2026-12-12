# Add Tag to fundraiser
1. Affected areas
    - Client side display
        - Require tag when creating fundraiser
        - Allow searching by tag as a separate field
        - allow multiple tag search by comma separation
        - Clicking on any of the tag in the fundraiser page brings to the homepage with the tag as filter
    - Server side filtering
        - Do what client does
    - DB relation
        - Add a new relation `FUNDRAISER_TAG` to allow for tagging